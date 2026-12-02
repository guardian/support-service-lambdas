import dayjs from 'dayjs';
import { z } from 'zod';
import type { EmailMessageWithUserId } from '@modules/email/email';
import { GuardianSubscriptionParser } from '@modules/guardian-subscription/guardianSubscriptionParser';
import { logger } from '@modules/logger/logger';
import { getIfDefined } from '@modules/nullAndUndefined';
import { generateProductCatalog } from '@modules/product-catalog/generateProductCatalog';
import { createSrApi } from '@modules/routing/apiGatewayHandler';
import { ZuoraError } from '@modules/zuora/errors/zuoraError';
import {
	zuoraAccountSchema,
	zuoraSubscriptionSchema,
} from '@modules/zuora/types';
import type { ZuoraSubscription } from '@modules/zuora/types';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { zuoraCatalogSchema } from '@modules/zuora-catalog/zuoraCatalogSchema';
import catalogJson from '../../../modules/zuora-catalog/test/fixtures/catalog-prod.json';
import accountJson from '../../product-switch-api/test/fixtures/account.json';
import supporterPlusJson from '../../product-switch-api/test/fixtures/already-switched-subscription.json';
import subscriptionJson from '../../product-switch-api/test/fixtures/subscription.json';
import { api } from '../src/cancel';

jest.mock('@hono/aws-lambda', () => ({ handle: jest.fn() }));

const catalog = zuoraCatalogSchema.parse(catalogJson);
const subscriptionParser = new GuardianSubscriptionParser(
	catalog,
	generateProductCatalog(catalog),
);
const account = zuoraAccountSchema.parse(accountJson);
const zuoraClient = new ZuoraClient({
	getAuthorisation: () =>
		Promise.resolve({ baseUrl: 'https://example.invalid', authHeaders: {} }),
});
const now = jest.fn(() => dayjs('2024-06-10'));
const sendEmail = jest.fn<Promise<unknown>, [EmailMessageWithUserId]>(() =>
	Promise.resolve(undefined),
);
const publishCancellationEvent = jest.fn(() => Promise.resolve(undefined));
const app = createSrApi(
	api,
	{
		zuoraClient,
		subscriptionParser,
		now,
		sendEmail,
		subscriptionEvents: { publishCancellationEvent },
	},
	'CODE',
);
const headers = { 'Content-Type': 'application/json' };
const missingSubscription = new ZuoraError(
	'Cannot find entity by key',
	{ status: 200, responseBody: {}, responseHeaders: {} },
	[{ code: '50000040', message: 'Cannot find entity by key' }],
);

function withPauseDiscount(subscription: ZuoraSubscription): ZuoraSubscription {
	const product = getIfDefined(
		catalog.products.find(({ name }) => name === 'Discounts'),
		'Missing Discounts product',
	);
	const ratePlan = getIfDefined(
		product.productRatePlans.find(
			({ name }) => name === 'Cancellation Save Discount - Free for 2 months',
		),
		'Missing contribution pause discount',
	);
	const template = getIfDefined(
		subscription.ratePlans[0],
		'Missing template plan',
	);
	const charge = getIfDefined(
		template.ratePlanCharges[0],
		'Missing template charge',
	);
	return {
		...subscription,
		ratePlans: [
			...subscription.ratePlans,
			{
				...template,
				id: 'pause-plan',
				productId: product.id,
				productName: product.name,
				productRatePlanId: ratePlan.id,
				ratePlanName: ratePlan.name,
				ratePlanCharges: ratePlan.productRatePlanCharges.map((discount) => ({
					...charge,
					id: 'pause-charge',
					productRatePlanChargeId: discount.id,
					name: discount.name,
					model: 'DiscountPercentage',
					price: null,
					discountPercentage: 100,
					billingPeriod: 'Month',
					upToPeriods: 2,
					upToPeriodsType: 'Months',
					effectiveStartDate: new Date('2024-06-01'),
					effectiveEndDate: new Date('2024-08-01'),
					chargedThroughDate: null,
				})),
			},
		],
	};
}

function preview(identityId?: string) {
	return app.request('/subscriptions/A-S12345678/preview-cancellation', {
		method: 'POST',
		headers: {
			...headers,
			...(identityId === undefined ? {} : { 'x-identity-id': identityId }),
		},
		body: '{}',
	});
}

describe('Cancellation API preview', () => {
	beforeEach(() => {
		jest.spyOn(logger, 'log').mockImplementation(() => undefined);
		jest.spyOn(logger, 'error').mockImplementation(() => undefined);
	});

	afterEach(() => {
		logger.resetContext();
		jest.restoreAllMocks();
	});

	it.each([account.basicInfo.identityId, undefined])(
		'previews an RC for its owner or a CSR (identity %s), using read-only calls',
		async (identityId) => {
			const get = jest
				.spyOn(zuoraClient, 'get')
				.mockResolvedValueOnce(zuoraSubscriptionSchema.parse(subscriptionJson))
				.mockResolvedValueOnce(account);
			const mutate = jest
				.spyOn(zuoraClient, 'fetch')
				.mockRejectedValue(new Error('Unexpected Zuora call'));
			const response = await preview(identityId);

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				type: 'immediate',
				willRefund: false,
			});
			expect(get).toHaveBeenNthCalledWith(
				1,
				'v1/subscriptions/A-S12345678',
				zuoraSubscriptionSchema,
			);
			expect(get).toHaveBeenCalledTimes(2);
			expect(mutate).not.toHaveBeenCalled();
		},
	);

	it('previews an RC with a pending amount change', async () => {
		const subscription = zuoraSubscriptionSchema.parse(subscriptionJson);
		for (const ratePlan of subscription.ratePlans) {
			for (const charge of ratePlan.ratePlanCharges) {
				charge.effectiveStartDate = new Date('2024-07-10');
				charge.price = 75;
			}
		}
		jest
			.spyOn(zuoraClient, 'get')
			.mockResolvedValueOnce(subscription)
			.mockResolvedValueOnce(account);

		const response = await preview();

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			type: 'immediate',
			willRefund: false,
		});
	});

	it('rejects a pending subscription card as unsupported rather than failing conversion', async () => {
		const product = getIfDefined(
			catalog.products.find(({ name }) => name === 'Newspaper Digital Voucher'),
			'Subscription card product missing from catalogue fixture',
		);
		const plan = getIfDefined(
			product.productRatePlans.find(({ name }) => name === 'Sixday+'),
			'Sixday+ plan missing from catalogue fixture',
		);
		const subscription = zuoraSubscriptionSchema.parse(subscriptionJson);
		const templatePlan = getIfDefined(
			subscription.ratePlans[0],
			'Missing template plan',
		);
		const templateCharge = getIfDefined(
			templatePlan.ratePlanCharges[0],
			'Missing template charge',
		);
		subscription.customerAcceptanceDate = new Date('2024-06-15');
		subscription.ratePlans = [
			{
				...templatePlan,
				productId: product.id,
				productName: product.name,
				productRatePlanId: plan.id,
				ratePlanName: plan.name,
				ratePlanCharges: plan.productRatePlanCharges.map((charge) => ({
					...templateCharge,
					id: charge.id,
					productRatePlanChargeId: charge.id,
					name: charge.name,
					effectiveStartDate: subscription.customerAcceptanceDate,
				})),
			},
		];
		jest
			.spyOn(zuoraClient, 'get')
			.mockResolvedValueOnce(subscription)
			.mockResolvedValueOnce(account);

		const response = await preview();

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			message:
				'Cancellation preview is currently only supported for recurring contributions',
		});
	});

	it.each(['missing', 'unowned'])(
		'returns the original identity error for a %s subscription before conversion',
		async (scenario) => {
			const get = jest.spyOn(zuoraClient, 'get');
			if (scenario === 'missing') {
				get.mockRejectedValueOnce(missingSubscription);
			} else {
				get
					.mockResolvedValueOnce(
						zuoraSubscriptionSchema.parse(subscriptionJson),
					)
					.mockResolvedValueOnce(account);
			}
			const convert = jest.spyOn(subscriptionParser, 'toGuardianSubscription');
			const response = await preview('12345');

			expect(response.status).toBe(400);
			expect(await response.json()).toEqual({
				message: 'Subscription does not belong to identity ID 12345',
			});
			expect(convert).not.toHaveBeenCalled();
		},
	);

	it.each([
		{
			name: 'already-cancelled subscriptions',
			subscription: { ...subscriptionJson, status: 'Cancelled', ratePlans: [] },
			message: 'Subscription is already cancelled',
		},
		{
			name: 'S+ subscriptions, even with a contribution charge',
			subscription: supporterPlusJson,
			message:
				'Cancellation preview is currently only supported for recurring contributions',
		},
	])('rejects $name', async ({ subscription, message }) => {
		jest
			.spyOn(zuoraClient, 'get')
			.mockResolvedValueOnce(zuoraSubscriptionSchema.parse(subscription))
			.mockResolvedValueOnce(account);

		const response = await preview(account.basicInfo.identityId);

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({ message });
	});

	it('reloads customer data and reevaluates the clock per request, excluding the charge end date', async () => {
		const subscription = zuoraSubscriptionSchema.parse(subscriptionJson);
		const get = jest
			.spyOn(zuoraClient, 'get')
			.mockResolvedValueOnce(subscription)
			.mockResolvedValueOnce(account)
			.mockResolvedValueOnce(subscription)
			.mockResolvedValueOnce(account);
		now
			.mockReturnValueOnce(dayjs('2025-05-08T23:59:59Z'))
			.mockReturnValueOnce(dayjs('2025-05-09T00:00:00Z'));

		expect((await preview()).status).toBe(200);
		expect((await preview()).status).toBe(400);
		expect(get).toHaveBeenCalledTimes(4);
	});
});

describe('Cancellation API execute', () => {
	let subscription = zuoraSubscriptionSchema.parse(subscriptionJson);
	let balance: number;
	let currentSegment: ZuoraSubscription;
	let currentSegmentOverride: unknown;
	let currentSegmentReads: number;
	let failCurrentSegment: boolean;
	let invoiceItems: Array<{
		InvoiceId: string;
		ServiceStartDate: string;
		ServiceEndDate: string;
	}>;
	let accountSubscriptions: Array<{
		subscriptionNumber: string;
		status: string;
		subscriptionEndDate?: string;
	}>;
	let failurePath: string | undefined;
	let failureMethod: string | undefined;
	let orderResponse: unknown;
	let calls: Array<{ path: string; method?: string; body: unknown }>;
	const errorLog = jest.fn<void, unknown[]>();

	function jsonResponse(body: unknown, status = 200) {
		return Promise.resolve(Response.json(body, { status }));
	}

	function cancel(
		body: unknown = { reason: 'mma_other' },
		identityId?: string,
	) {
		return app.request('/subscriptions/A-S12345678/cancel', {
			method: 'POST',
			headers: {
				...headers,
				...(identityId ? { 'x-identity-id': identityId } : {}),
			},
			body: JSON.stringify(body),
		});
	}

	beforeEach(() => {
		subscription = zuoraSubscriptionSchema.parse(subscriptionJson);
		balance = 0;
		currentSegment = zuoraSubscriptionSchema.parse(subscriptionJson);
		for (const plan of currentSegment.ratePlans) {
			for (const charge of plan.ratePlanCharges) {
				charge.chargedThroughDate = new Date('2024-07-01');
			}
		}
		currentSegmentOverride = undefined;
		currentSegmentReads = 0;
		failCurrentSegment = false;
		invoiceItems = [
			{
				InvoiceId: 'invoice-1',
				ServiceStartDate: '2024-06-01',
				ServiceEndDate: '2024-06-30',
			},
		];
		accountSubscriptions = [
			{ subscriptionNumber: 'A-S12345678', status: 'Active' },
		];
		failurePath = undefined;
		failureMethod = undefined;
		orderResponse = {
			success: true,
			status: 'Completed',
			orderNumber: 'O-123',
		};
		calls = [];
		now.mockReset().mockReturnValue(dayjs('2024-06-10'));
		sendEmail.mockReset().mockResolvedValue(undefined);
		publishCancellationEvent.mockReset().mockResolvedValue(undefined);
		jest.spyOn(logger, 'log').mockImplementation(() => undefined);
		errorLog.mockClear();
		jest.spyOn(logger, 'error').mockImplementation(errorLog);
		jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
		jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
		jest.spyOn(global, 'fetch').mockImplementation((url, options) => {
			const requestUrl = new URL(
				url instanceof Request ? url.url : url.toString(),
			);
			const path = requestUrl.pathname;
			const body: unknown =
				typeof options?.body === 'string'
					? JSON.parse(options.body)
					: undefined;
			calls.push({ path, method: options?.method, body });
			if (
				path === failurePath &&
				(failureMethod === undefined || failureMethod === options?.method)
			) {
				return jsonResponse({ message: 'Upstream failed' }, 500);
			}
			if (path.startsWith('/v1/subscriptions/accounts/')) {
				return jsonResponse({ subscriptions: accountSubscriptions });
			}
			if (path.startsWith('/v1/subscriptions/')) {
				if (
					requestUrl.searchParams.get('charge-detail') === 'current-segment'
				) {
					currentSegmentReads++;
					return failCurrentSegment
						? jsonResponse({ message: 'Current segment unavailable' }, 500)
						: jsonResponse(currentSegmentOverride ?? currentSegment);
				}
				return jsonResponse(
					options?.method === 'PUT' ? { success: true } : subscription,
				);
			}
			if (path.startsWith('/v1/accounts/')) {
				return jsonResponse(
					options?.method === 'PUT' ? { success: true } : accountJson,
				);
			}
			if (path === '/v1/action/query') {
				const query = z.object({ queryString: z.string() }).parse(body);
				return jsonResponse({
					done: true,
					records: query.queryString.includes('FROM InvoiceItem')
						? invoiceItems
						: balance > 0
							? [
									{
										Id: 'invoice-1',
										Balance: balance,
										DueDate: '2024-06-15',
									},
								]
							: [],
				});
			}
			if (path === '/v1/orders') {
				return jsonResponse(orderResponse);
			}
			throw new Error(`Unexpected HTTP call: ${path}`);
		});
	});

	afterEach(() => {
		logger.resetContext();
		jest.restoreAllMocks();
	});

	it.each([0, 10])(
		'cancels a contribution paused by a 100%% discount with balance %s',
		async (outstanding) => {
			balance = outstanding;
			subscription = withPauseDiscount(subscription);
			currentSegment = withPauseDiscount(currentSegment);
			expect((await cancel()).status).toBe(200);
			expect(currentSegmentReads).toBe(outstanding > 0 ? 0 : 1);
			expect(calls.at(-1)?.body).toMatchObject({
				subscriptions: [
					{
						orderActions: [
							{
								cancelSubscription: {
									cancellationEffectiveDate:
										outstanding > 0 ? '2024-06-01' : '2024-07-01',
								},
							},
						],
					},
				],
			});
			expect(sendEmail).toHaveBeenCalledTimes(1);
			expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
		},
	);

	it('treats empty current-segment charge arrays as no current paid period', async () => {
		currentSegment.ratePlans = currentSegment.ratePlans.map((plan) => ({
			...plan,
			ratePlanCharges: [],
		}));
		expect((await cancel()).status).toBe(200);
		expect(calls.at(-1)?.body).toMatchObject({
			subscriptions: [
				{
					orderActions: [
						{
							cancelSubscription: { cancellationEffectiveDate: '2024-06-10' },
						},
					],
				},
			],
		});
	});

	it.each([account.basicInfo.identityId, undefined])(
		'cancels a paid RC for owner/CSR %s at period end, responding immediate/no-refund',
		async (identityId) => {
			const response = await cancel({ reason: '  mma_other  ' }, identityId);
			expect(response.status).toBe(200);
			expect(currentSegmentReads).toBe(1);
			expect(await response.json()).toEqual({
				type: 'immediate',
				willRefund: false,
			});
			expect(calls.filter(({ method }) => method === 'PUT')).toEqual([
				{
					path: `/v1/accounts/${subscription.accountNumber}`,
					method: 'PUT',
					body: { autoPay: false },
				},
				{
					path: '/v1/subscriptions/A-S12345678',
					method: 'PUT',
					body: {
						CancellationReason__c: 'Customer',
						UserCancellationReason__c: 'mma_other',
					},
				},
			]);
			expect(calls.at(-1)).toMatchObject({
				path: '/v1/orders',
				body: {
					orderDate: '2024-06-10',
					processingOptions: { runBilling: false, collectPayment: false },
					subscriptions: [
						{
							orderActions: [
								{
									type: 'CancelSubscription',
									cancelSubscription: {
										cancellationEffectiveDate: '2024-07-01',
									},
								},
							],
						},
					],
				},
			});
			expect(sendEmail).toHaveBeenCalledWith(
				expect.objectContaining({
					IdentityUserId: account.basicInfo.identityId,
					DataExtensionName: 'subscription-cancelled-email',
					To: {
						Address: account.billToContact.workEmail,
						ContactAttributes: {
							SubscriberAttributes: {
								first_name: account.billToContact.firstName,
								last_name: account.billToContact.lastName,
								product_type: 'Contribution',
							},
						},
					},
				}),
			);
			expect(publishCancellationEvent).toHaveBeenCalledWith({
				subscriptionNumber: 'A-S12345678',
				orderNumber: 'O-123',
				allowUserNotifications: true,
			});
		},
	);

	it.each([5, 10])(
		'backdates an unpaid/partially paid invoice (balance %s) without a grace period',
		async (outstanding) => {
			balance = outstanding;
			now.mockReturnValue(dayjs('2024-06-02'));
			expect((await cancel()).status).toBe(200);
			expect(currentSegmentReads).toBe(0);
			expect(sendEmail).toHaveBeenCalledTimes(1);
			expect(
				sendEmail.mock.calls[0]?.[0].To.ContactAttributes.SubscriberAttributes,
			).not.toHaveProperty('cancellation_effective_date');
			expect(calls.at(-1)?.body).toMatchObject({
				subscriptions: [
					{
						orderActions: [
							{
								cancelSubscription: {
									cancellationEffectiveDate: '2024-06-01',
								},
							},
						],
					},
				],
			});
		},
	);

	it('cancels today when there is no outstanding debt and no current paid plan', async () => {
		invoiceItems = [];
		currentSegment.ratePlans = [];
		expect((await cancel()).status).toBe(200);
		expect(calls.at(-1)?.body).toMatchObject({
			subscriptions: [
				{
					orderActions: [
						{
							cancelSubscription: {
								cancellationEffectiveDate: '2024-06-10',
							},
						},
					],
				},
			],
		});
	});

	it('uses the earliest subscription service start across outstanding invoices without reading current segments', async () => {
		balance = 10;
		invoiceItems.push({
			InvoiceId: 'invoice-1',
			ServiceStartDate: '2024-05-01',
			ServiceEndDate: '2024-05-31',
		});
		expect((await cancel()).status).toBe(200);
		expect(currentSegmentReads).toBe(0);
		expect(calls.at(-1)?.body).toMatchObject({
			subscriptions: [
				{
					orderActions: [
						{
							cancelSubscription: { cancellationEffectiveDate: '2024-05-01' },
						},
					],
				},
			],
		});
	});
	it('uses charged-through date when all outstanding account invoices are for another subscription', async () => {
		balance = 10;
		invoiceItems = [];
		expect((await cancel()).status).toBe(200);
		expect(currentSegmentReads).toBe(1);
		expect(calls.at(-1)?.body).toMatchObject({
			subscriptions: [
				{
					orderActions: [
						{
							cancelSubscription: { cancellationEffectiveDate: '2024-07-01' },
						},
					],
				},
			],
		});
	});

	it('propagates a failed current-segment read without mutations or notifications', async () => {
		failCurrentSegment = true;
		expect((await cancel()).status).toBe(500);
		expect(calls.some(({ method }) => method === 'PUT')).toBe(false);
		expect(sendEmail).not.toHaveBeenCalled();
		expect(publishCancellationEvent).not.toHaveBeenCalled();
	});

	it.each(['invalid', null])(
		'rejects invalid/missing current charged-through date %s without mutations',
		async (chargedThroughDate) => {
			currentSegmentOverride = {
				...currentSegment,
				ratePlans: currentSegment.ratePlans.map((plan) => ({
					...plan,
					ratePlanCharges: plan.ratePlanCharges.map((charge) => ({
						...charge,
						chargedThroughDate,
					})),
				})),
			};
			expect((await cancel()).status).toBe(500);
			expect(calls.some(({ method }) => method === 'PUT')).toBe(false);
			expect(sendEmail).not.toHaveBeenCalled();
			expect(publishCancellationEvent).not.toHaveBeenCalled();
		},
	);

	it.each([{}, { reason: null }, { reason: '' }, { reason: '  ' }])(
		'rejects invalid reason %j without looking up customer data',
		async (body) => {
			expect((await cancel(body)).status).toBe(400);
			expect(calls).toEqual([]);
			expect(sendEmail).not.toHaveBeenCalled();
			expect(publishCancellationEvent).not.toHaveBeenCalled();
		},
	);

	it('checks ownership before rejecting an already-cancelled subscription', async () => {
		subscription.status = 'Cancelled';
		const convert = jest.spyOn(subscriptionParser, 'toGuardianSubscription');
		expect((await cancel(undefined, '12345')).status).toBe(400);
		expect((await cancel()).status).toBe(500);
		expect(convert).not.toHaveBeenCalled();
		expect(calls.every(({ method }) => method === 'GET')).toBe(true);
		expect(sendEmail).not.toHaveBeenCalled();
		expect(publishCancellationEvent).not.toHaveBeenCalled();
	});

	it('rejects S+ before invoice reads or mutations', async () => {
		subscription = zuoraSubscriptionSchema.parse(supporterPlusJson);
		expect((await cancel()).status).toBe(400);
		expect(calls).toHaveLength(2);
		expect(sendEmail).not.toHaveBeenCalled();
	});

	it.each(['Active', 'PendingActivation', 'Cancelled'])(
		'preserves AutoPay for another %s subscription that may require collection',
		async (status) => {
			accountSubscriptions.push({
				subscriptionNumber: 'A-S-other',
				status,
				subscriptionEndDate: '2024-08-01',
			});
			expect((await cancel()).status).toBe(200);
			expect(calls.filter(({ method }) => method === 'PUT')).toHaveLength(1);
			expect(
				calls.find(({ body }) => JSON.stringify(body) === '{"autoPay":false}'),
			).toBeUndefined();
		},
	);

	it('does not let a demonstrably finished cancellation keep AutoPay on', async () => {
		accountSubscriptions.push({
			subscriptionNumber: 'A-S-other',
			status: 'Cancelled',
			subscriptionEndDate: '2024-06-01',
		});
		expect((await cancel()).status).toBe(200);
		expect(calls.filter(({ method }) => method === 'PUT')).toHaveLength(2);
	});

	it.each([
		'/v1/action/query',
		`/v1/subscriptions/accounts/${subscriptionJson.accountNumber}`,
		`/v1/accounts/${subscriptionJson.accountNumber}`,
		'/v1/subscriptions/A-S12345678',
		'/v1/orders',
	])('does not notify or proceed after failure at %s', async (path) => {
		failurePath = path;
		expect((await cancel()).status).toBe(500);
		expect(calls.at(-1)?.path).toBe(path);
		expect(sendEmail).not.toHaveBeenCalled();
		expect(publishCancellationEvent).not.toHaveBeenCalled();
	});

	it.each([
		`/v1/accounts/${subscriptionJson.accountNumber}`,
		'/v1/subscriptions/A-S12345678',
	])('stops before the order when the PUT to %s fails', async (path) => {
		failurePath = path;
		failureMethod = 'PUT';
		expect((await cancel()).status).toBe(500);
		expect(calls.at(-1)).toMatchObject({ path, method: 'PUT' });
		expect(calls.some(({ path }) => path === '/v1/orders')).toBe(false);
		expect(sendEmail).not.toHaveBeenCalled();
		expect(publishCancellationEvent).not.toHaveBeenCalled();
	});

	it.each([
		{ success: false },
		{ success: true, status: 'Pending', orderNumber: 'O-123' },
		{ success: true, status: 'Completed' },
	])('does not notify for unconfirmed order response %j', async (result) => {
		orderResponse = result;
		expect((await cancel()).status).toBe(500);
		expect(sendEmail).not.toHaveBeenCalled();
		expect(publishCancellationEvent).not.toHaveBeenCalled();
	});

	it.each(['email', 'event', 'both'])(
		'attempts both post-success actions and returns 500 when %s fails',
		async (failed) => {
			if (failed !== 'event') {
				sendEmail.mockRejectedValue(new Error('Email failed'));
			}
			if (failed !== 'email') {
				publishCancellationEvent.mockRejectedValue(new Error('Event failed'));
			}
			expect((await cancel()).status).toBe(500);
			expect(sendEmail).toHaveBeenCalledTimes(1);
			expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
			expect(errorLog).toHaveBeenCalledWith(
				'API request failed',
				expect.any(AggregateError),
			);
			const error: unknown = errorLog.mock.calls[0]?.[1];
			if (!(error instanceof AggregateError)) {
				throw new Error('Expected an aggregate post-cancellation error');
			}
			expect(error.message).toContain(
				'Post-cancellation actions for order O-123',
			);
			expect(error.message).toContain(
				failed === 'event'
					? 'cancellation event failed'
					: 'confirmation email failed',
			);
			expect(error.errors).toHaveLength(failed === 'both' ? 2 : 1);
		},
	);

	it('returns 500 on repeat execute without rewriting or resending', async () => {
		expect((await cancel()).status).toBe(200);
		subscription.status = 'Cancelled';
		const previousCallCount = calls.length;
		expect((await cancel()).status).toBe(500);
		expect(calls.slice(previousCallCount)).toHaveLength(2);
		expect(sendEmail).toHaveBeenCalledTimes(1);
		expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
	});
});
