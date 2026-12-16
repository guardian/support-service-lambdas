import {
	StartExecutionCommand,
	type StartExecutionCommandOutput,
} from '@aws-sdk/client-sfn';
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
import legacyHolidayCreditJson from '../../../modules/guardian-subscription/test/fixtures/legacyHolidayCreditMismatchSubscription.json';
import catalogJson from '../../../modules/zuora-catalog/test/fixtures/catalog-prod.json';
import accountJson from '../../product-switch-api/test/fixtures/account.json';
import supporterPlusJson from '../../product-switch-api/test/fixtures/already-switched-subscription.json';
import subscriptionJson from '../../product-switch-api/test/fixtures/subscription.json';
import { api } from '../src/cancel';
import * as cancellationCatalog from '../src/cancel/cancellationRules/cancellationCatalog';
import {
	createRefundWorkflowStarter,
	type StartRefundWorkflow,
} from '../src/cancel/startRefundWorkflow';
import { refundWorkflowInputSchema } from '../src/refund/refundWorkflowInput';

jest.mock('@hono/aws-lambda', () => ({ handle: jest.fn() }));

const catalog = zuoraCatalogSchema.parse(catalogJson);
const productCatalog = generateProductCatalog(catalog);
const subscriptionParser = new GuardianSubscriptionParser(
	catalog,
	productCatalog,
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
const startRefundWorkflow = jest.fn<
	Promise<void>,
	Parameters<StartRefundWorkflow>
>(() => Promise.resolve());
const app = createSrApi(
	api,
	{
		zuoraClient,
		subscriptionParser,
		now,
		sendEmail,
		startRefundWorkflow,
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

it.each([
	[
		'CODE',
		'arn:aws:states:eu-west-1:123456789012:stateMachine:cancellation-api-refund-CODE',
	],
	[
		'PROD',
		'arn:aws:states:eu-west-1:123456789012:stateMachine:cancellation-api-refund-PROD',
	],
] as const)(
	'starts the %s workflow with the selected product in a non-PII execution name',
	async (stage, arn) => {
		const send = jest.fn<
			Promise<StartExecutionCommandOutput>,
			[StartExecutionCommand]
		>(() =>
			Promise.resolve({
				executionArn: `${arn}:execution`,
				startDate: new Date(),
				$metadata: {},
			}),
		);
		const input = refundWorkflowInputSchema.parse({
			subscriptionNumber: 'A-S12345678',
			accountNumber: 'A00000001',
			cancellationOrderNumber: 'O-123',
			cancellationBillingDate: '2024-06-10',
			cancellationEffectiveDate: '2024-06-01',
			refundDue: false,
		});
		const getAccountId = jest.fn(() => Promise.resolve('123456789012'));
		const startWorkflow = createRefundWorkflowStarter(
			stage,
			{ send },
			getAccountId,
		);
		expect(getAccountId).not.toHaveBeenCalled();
		const context = {
			product: 'GuardianWeeklyRestOfWorld',
			trigger: 'Backdate-PaymentFailure',
		} as const;
		await Promise.all([
			startWorkflow(input, context),
			startWorkflow(input, context),
		]);
		expect(getAccountId).toHaveBeenCalledTimes(1);
		expect(send).toHaveBeenCalledTimes(2);
		const command = send.mock.calls[0]?.[0];
		expect(command).toBeInstanceOf(StartExecutionCommand);
		expect(command?.input.stateMachineArn).toBe(arn);
		expect(command?.input.name).toMatch(
			/^GuardianWeeklyRestOfWorld-Backdate-PaymentFailure-[A-Za-z0-9_-]{20}$/,
		);
		expect(command?.input.name?.length).toBeLessThanOrEqual(80);
		expect(command?.input.input).toBe(JSON.stringify(input));
	},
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

function preview(identityId?: string, applyDmccaRules?: boolean) {
	return app.request('/subscriptions/A-S12345678/preview-cancellation', {
		method: 'POST',
		headers: {
			...headers,
			...(identityId === undefined ? {} : { 'x-identity-id': identityId }),
		},
		body: JSON.stringify({ applyDmccaRules }),
	});
}

function unrecognisedPlan(subscription: ZuoraSubscription) {
	const product = getIfDefined(
		catalog.products.find(({ name }) => name === 'Staff Membership'),
		'Missing Staff Membership catalogue fixture',
	);
	const plan = getIfDefined(product.productRatePlans[0], 'Missing plan');
	const template = getIfDefined(
		subscription.ratePlans[0],
		'Missing template plan',
	);
	const charge = getIfDefined(
		template.ratePlanCharges[0],
		'Missing template charge',
	);
	return {
		...template,
		id: 'unrecognised-plan',
		productId: product.id,
		productName: product.name,
		productRatePlanId: plan.id,
		ratePlanName: plan.name,
		ratePlanCharges: plan.productRatePlanCharges.map((catalogCharge) => ({
			...charge,
			productRatePlanChargeId: catalogCharge.id,
			name: catalogCharge.name,
		})),
	};
}

function supporterPlusPreviewSubscription({
	lastPlanAddedDate,
	chargedThroughDate,
	topUpChargedThroughDate = chargedThroughDate,
}: {
	lastPlanAddedDate?: string | null;
	chargedThroughDate: string | null;
	topUpChargedThroughDate?: string | null;
}) {
	return zuoraSubscriptionSchema.parse({
		...supporterPlusJson,
		...(lastPlanAddedDate === undefined
			? {}
			: { LastPlanAddedDate__c: lastPlanAddedDate }),
		ratePlans: supporterPlusJson.ratePlans.map((plan) => ({
			...plan,
			ratePlanCharges: plan.ratePlanCharges.map((charge) =>
				charge.name === 'Supporter Plus Monthly Charge'
					? { ...charge, chargedThroughDate }
					: charge.name === 'Contribution'
						? { ...charge, chargedThroughDate: topUpChargedThroughDate }
						: charge,
			),
		})),
	});
}

function invoiceItem(
	InvoiceId: string,
	ChargeDate: string,
	ChargeAmount = 10,
	period?: {
		ServiceStartDate: string;
		ServiceEndDate: string;
		ProductName: string;
		ChargeName?: string;
		AppliedToInvoiceItemId?: string;
	},
) {
	return {
		Id: `${InvoiceId}-${ChargeDate}-${ChargeAmount}`,
		InvoiceId,
		ChargeDate,
		ChargeAmount,
		TaxAmount: 0,
		ServiceStartDate: ChargeDate.slice(0, 10),
		ServiceEndDate: dayjs(ChargeDate.slice(0, 10))
			.add(1, 'month')
			.subtract(1, 'day')
			.format('YYYY-MM-DD'),
		...period,
	};
}

const digitalProductNames = {
	DigitalSubscription: 'Digital Pack',
	GuardianAdLite: 'Guardian Ad-Lite',
} as const;

function digitalSubscription({
	productKey = 'DigitalSubscription',
	acquisitionDate,
	acceptanceDate = acquisitionDate,
	lastPlanAddedDate,
	chargeStart = acceptanceDate,
	ratePlanKey = 'Monthly',
	chargedThroughDate = '2024-07-01',
}: {
	productKey?: keyof typeof digitalProductNames;
	acquisitionDate: string;
	acceptanceDate?: string;
	lastPlanAddedDate?: string;
	chargeStart?: string;
	ratePlanKey?: keyof typeof productCatalog.DigitalSubscription.ratePlans;
	chargedThroughDate?: string;
}) {
	const productName = digitalProductNames[productKey];
	const product = getIfDefined(
		catalog.products.find(({ name }) => name === productName),
		`Missing ${productName} fixture`,
	);
	const cataloguePlan =
		productKey === 'GuardianAdLite'
			? productCatalog.GuardianAdLite.ratePlans.Monthly
			: productCatalog.DigitalSubscription.ratePlans[ratePlanKey];
	const ratePlan = getIfDefined(
		product.productRatePlans.find(({ id }) => id === cataloguePlan.id),
		`Missing ${productName} rate plan`,
	);
	const template = getIfDefined(
		supporterPlusJson.ratePlans[0],
		'Missing template plan',
	);
	const templateCharge = getIfDefined(
		template.ratePlanCharges[0],
		'Missing template charge',
	);
	return zuoraSubscriptionSchema.parse({
		...supporterPlusJson,
		contractEffectiveDate: acquisitionDate,
		customerAcceptanceDate: acceptanceDate,
		subscriptionStartDate: acquisitionDate,
		LastPlanAddedDate__c: lastPlanAddedDate,
		ratePlans: [
			{
				...template,
				lastChangeType: 'Add',
				productName: product.name,
				productId: product.id,
				productRatePlanId: ratePlan.id,
				ratePlanName: ratePlan.name,
				ratePlanCharges: ratePlan.productRatePlanCharges.map((charge) => ({
					...templateCharge,
					id: charge.id,
					productRatePlanChargeId: charge.id,
					name: charge.name,
					billingPeriod: charge.billingPeriod,
					triggerEvent: charge.triggerEvent,
					effectiveStartDate: chargeStart,
					effectiveEndDate: '2025-06-01',
					chargedThroughDate,
				})),
			},
		],
	});
}

const printProductNames = {
	GuardianWeeklyDomestic: 'Guardian Weekly - Domestic',
	GuardianWeeklyRestOfWorld: 'Guardian Weekly - ROW',
	HomeDelivery: 'Newspaper Delivery',
	NationalDelivery: 'Newspaper - National Delivery',
	NewspaperVoucher: 'Newspaper Voucher',
	SubscriptionCard: 'Newspaper Digital Voucher',
} as const;

function printSubscriptionFixture(
	productKey: keyof typeof printProductNames,
	plan: { id: string },
	{ serviceStart = '2024-05-26', chargedThrough = '2024-07-01' } = {},
) {
	const product = getIfDefined(
		catalog.products.find(({ name }) => name === printProductNames[productKey]),
		'Missing print product fixture',
	);
	const ratePlan = getIfDefined(
		product.productRatePlans.find(({ id }) => id === plan.id),
		'Missing print rate plan fixture',
	);
	const template = getIfDefined(
		legacyHolidayCreditJson.ratePlans.find(
			({ productName }) => productName === 'Guardian Weekly - Domestic',
		),
		'Missing Guardian Weekly subscription fixture',
	);
	const charge = getIfDefined(
		template.ratePlanCharges[0],
		'Missing Guardian Weekly charge fixture',
	);
	return zuoraSubscriptionSchema.parse({
		...subscriptionJson,
		contractEffectiveDate: '2024-04-01',
		customerAcceptanceDate: serviceStart,
		LastPlanAddedDate__c: '2024-04-01',
		ratePlans: [
			{
				...template,
				lastChangeType: 'Add',
				productId: product.id,
				productName: product.name,
				productRatePlanId: ratePlan.id,
				ratePlanName: ratePlan.name,
				ratePlanCharges: ratePlan.productRatePlanCharges.map(
					(catalogCharge) => ({
						...charge,
						id: catalogCharge.id,
						productRatePlanChargeId: catalogCharge.id,
						name: catalogCharge.name,
						billingPeriod: catalogCharge.billingPeriod,
						effectiveStartDate: serviceStart,
						effectiveEndDate: '2025-06-01',
						chargedThroughDate: chargedThrough,
					}),
				),
			},
		],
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
			const readInvoices = jest
				.spyOn(zuoraClient, 'post')
				.mockResolvedValueOnce({ done: true, records: [] });
			const mutate = jest
				.spyOn(zuoraClient, 'fetch')
				.mockRejectedValue(new Error('Unexpected Zuora call'));
			const response = await preview(identityId);

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				type: 'immediate',
				willRefund: false,
			});
			expect(logger.getMessage('test', 'preview')).toContain(
				'A-S12345678 Contributor Annual ',
			);
			expect(get).toHaveBeenNthCalledWith(
				1,
				'v1/subscriptions/A-S12345678?charge-detail=current-segment',
				zuoraSubscriptionSchema,
			);
			expect(get).toHaveBeenCalledTimes(2);
			expect(readInvoices).not.toHaveBeenCalled();
			expect(mutate).not.toHaveBeenCalled();
		},
	);

	it('previews an RC with a pending amount change', async () => {
		const subscription = zuoraSubscriptionSchema.parse(subscriptionJson);
		subscription.ratePlans.push(
			...subscription.ratePlans.map((plan) => ({
				...plan,
				id: 'future-plan',
				ratePlanCharges: plan.ratePlanCharges.map((charge) => ({
					...charge,
					effectiveStartDate: new Date('2024-07-10'),
					price: 75,
				})),
			})),
		);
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

	it('previews immediate/no-refund when an upcoming S+ plan has no current charges', async () => {
		const subscription = supporterPlusPreviewSubscription({
			lastPlanAddedDate: '2024-06-09',
			chargedThroughDate: null,
		});
		subscription.ratePlans = subscription.ratePlans.map((plan) => ({
			...plan,
			ratePlanCharges: [],
		}));
		const get = jest
			.spyOn(zuoraClient, 'get')
			.mockResolvedValueOnce(subscription)
			.mockResolvedValueOnce(account);
		const response = await preview(account.basicInfo.identityId);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			type: 'immediate',
			willRefund: false,
		});
		expect(get).toHaveBeenCalledTimes(2);
	});

	it.each([true, false])(
		'previews S+ with one subscription lookup (refund due: %s)',
		async (willRefund) => {
			const subscription = supporterPlusPreviewSubscription({
				lastPlanAddedDate: willRefund ? '2024-05-27' : undefined,
				chargedThroughDate: willRefund ? null : '2024-07-06',
			});
			if (!willRefund) {
				const plan = getIfDefined(
					subscription.ratePlans.find(
						({ productName }) => productName === 'Supporter Plus',
					),
					'Missing S+ fixture plan',
				);
				subscription.ratePlans.push({
					...plan,
					id: 'future-s-plus-plan',
					ratePlanCharges: plan.ratePlanCharges.map((charge) => ({
						...charge,
						effectiveStartDate: new Date('2024-06-11'),
						chargedThroughDate: new Date('2024-10-06'),
					})),
				});
			}
			const get = jest
				.spyOn(zuoraClient, 'get')
				.mockResolvedValueOnce(subscription)
				.mockResolvedValueOnce(account);
			const readInvoices = jest
				.spyOn(zuoraClient, 'post')
				.mockResolvedValueOnce({ done: true, records: [] });
			const mutate = jest
				.spyOn(zuoraClient, 'fetch')
				.mockRejectedValue(new Error('Unexpected Zuora call'));

			const response = await preview(account.basicInfo.identityId);

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(
				willRefund
					? { type: 'immediate', willRefund: true }
					: { type: 'scheduled', accessEndDate: '2024-07-06' },
			);
			expect(get).toHaveBeenNthCalledWith(
				1,
				'v1/subscriptions/A-S12345678?charge-detail=current-segment',
				zuoraSubscriptionSchema,
			);
			expect(get).toHaveBeenCalledTimes(2);
			expect(readInvoices).toHaveBeenCalledTimes(willRefund ? 0 : 1);
			expect(mutate).not.toHaveBeenCalled();
			expect(sendEmail).not.toHaveBeenCalled();
			expect(publishCancellationEvent).not.toHaveBeenCalled();
		},
	);

	it.each([
		{
			latestBalance: 0,
			olderBalance: 10,
			status: 500,
			expected: { message: 'Internal server error' },
		},
		{
			latestBalance: 10,
			olderBalance: 0,
			oldestBalance: 10,
			status: 200,
			expected: { type: 'immediate', willRefund: false },
		},
		{
			latestBalance: 10,
			olderBalance: 10,
			status: 200,
			expected: { type: 'immediate', willRefund: false },
		},
		{
			latestBalance: null,
			olderBalance: 10,
			status: 200,
			expected: { type: 'immediate', willRefund: false },
		},
	])(
		'previews S+ with latest balance $latestBalance and previous balance $olderBalance',
		async ({
			latestBalance,
			olderBalance,
			oldestBalance = 0,
			status,
			expected,
		}) => {
			jest
				.spyOn(zuoraClient, 'get')
				.mockResolvedValueOnce(
					supporterPlusPreviewSubscription({
						chargedThroughDate: '2024-07-06',
					}),
				)
				.mockResolvedValueOnce(account);
			const post = jest
				.spyOn(zuoraClient, 'post')
				.mockResolvedValueOnce({
					done: true,
					records: [
						invoiceItem('oldest', '2024-04-06T00:00:00'),
						invoiceItem('older', '2024-05-06T00:00:00'),
						invoiceItem('latest', '2024-06-06T00:00:00'),
						invoiceItem('free', '2024-06-07T00:00:00', 0),
					],
				})
				.mockResolvedValueOnce({
					done: true,
					records: [
						{
							Id: 'oldest',
							Amount: 10,
							Balance: oldestBalance,
							InvoiceDate: dayjs('2024-04-06'),
						},
						{
							Id: 'older',
							Amount: 10,
							Balance: olderBalance,
							InvoiceDate: dayjs('2024-05-06'),
						},
						...(latestBalance === null
							? []
							: [
									{
										Id: 'latest',
										Amount: 10,
										Balance: latestBalance,
										InvoiceDate: dayjs('2024-06-06'),
									},
								]),
					],
				});
			const fetch = jest
				.spyOn(zuoraClient, 'fetch')
				.mockRejectedValue(new Error('Unexpected Zuora call'));

			const response = await preview(account.basicInfo.identityId);
			expect(response.status).toBe(status);
			expect(await response.json()).toEqual(expected);
			expect(post).toHaveBeenCalledTimes(2);
			expect(post.mock.calls[0]?.[1]).toContain(
				'from InvoiceItem where SubscriptionNumber',
			);
			expect(post.mock.calls[1]?.[1]).toContain(
				"Id = 'latest' and Status = 'Posted'",
			);
			expect(post.mock.calls[1]?.[1]).toContain(
				"Id = 'older' and Status = 'Posted'",
			);
			expect(post.mock.calls[1]?.[1]).toContain("Id = 'free'");
			expect(fetch).not.toHaveBeenCalled();
			expect(sendEmail).not.toHaveBeenCalled();
			expect(publishCancellationEvent).not.toHaveBeenCalled();
		},
	);

	it('rejects S+ when only some of the catalogue-matched charges are current', async () => {
		const subscription = supporterPlusPreviewSubscription({
			chargedThroughDate: '2024-07-06',
		});
		const topUp = getIfDefined(
			subscription.ratePlans
				.flatMap(({ ratePlanCharges }) => ratePlanCharges)
				.find(({ name }) => name === 'Contribution'),
			'Missing S+ fixture top-up',
		);
		topUp.effectiveEndDate = new Date('2024-06-10');
		jest
			.spyOn(zuoraClient, 'get')
			.mockResolvedValueOnce(subscription)
			.mockResolvedValueOnce(account);

		expect((await preview(account.basicInfo.identityId)).status).toBe(500);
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

	it('rejects preview of an already-cancelled subscription', async () => {
		jest
			.spyOn(zuoraClient, 'get')
			.mockResolvedValueOnce(
				zuoraSubscriptionSchema.parse({
					...subscriptionJson,
					status: 'Cancelled',
					ratePlans: [],
				}),
			)
			.mockResolvedValueOnce(account);

		const response = await preview(account.basicInfo.identityId);

		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			message: 'Subscription is already cancelled',
		});
	});

	it('treats an RC with charges ending today as no current plan', async () => {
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
		const response = await preview();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			type: 'immediate',
			willRefund: false,
		});
		expect(get).toHaveBeenCalledTimes(4);
	});
});

describe('Cancellation API execute', () => {
	let subscription = zuoraSubscriptionSchema.parse(subscriptionJson);
	let balance: number;
	let invoiceAmount: number;
	let invoiceDate: string;
	let invoiceDatesById: Record<string, string>;
	let billToCountry: string | undefined;
	let soldToCountry: string | undefined;
	let accountCurrency: string;
	let paymentGateway: typeof account.billingAndPayment.paymentGateway;
	let unpaidInvoiceIds: string[];
	let subscriptionInvoiceItems: Array<ReturnType<typeof invoiceItem>>;
	let currentSegmentReads: number;
	let invoiceItems: Array<{
		InvoiceId: string;
		ServiceStartDate: string;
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

	function expectCancellationDate(date: string) {
		expect(calls.find(({ path }) => path === '/v1/orders')).toMatchObject({
			path: '/v1/orders',
			body: {
				subscriptions: [
					{
						orderActions: [
							{ cancelSubscription: { cancellationEffectiveDate: date } },
						],
					},
				],
			},
		});
	}

	beforeEach(() => {
		subscription = zuoraSubscriptionSchema.parse(subscriptionJson);
		balance = 0;
		invoiceAmount = 10;
		invoiceDate = '2024-06-01';
		invoiceDatesById = {};
		billToCountry = undefined;
		soldToCountry = undefined;
		accountCurrency = accountJson.metrics.currency;
		paymentGateway = account.billingAndPayment.paymentGateway;
		for (const plan of subscription.ratePlans) {
			for (const charge of plan.ratePlanCharges) {
				charge.chargedThroughDate = new Date('2024-07-01');
			}
		}
		currentSegmentReads = 0;
		unpaidInvoiceIds = ['invoice-1'];
		subscriptionInvoiceItems = [
			invoiceItem('invoice-1', '2024-06-01T00:00:00'),
		];
		invoiceItems = [
			{
				InvoiceId: 'invoice-1',
				ServiceStartDate: '2024-06-01',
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
		startRefundWorkflow.mockReset().mockResolvedValue(undefined);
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
					return jsonResponse({
						...subscription,
						LastPlanAddedDate__c:
							subscription.LastPlanAddedDate__c?.format('YYYY-MM-DD') ??
							subscription.LastPlanAddedDate__c,
					});
				}
				if (options?.method === 'PUT') {
					return jsonResponse({ success: true });
				}
			}
			if (path.startsWith('/v1/accounts/')) {
				return jsonResponse(
					options?.method === 'PUT'
						? { success: true }
						: {
								...accountJson,
								billToContact: {
									...accountJson.billToContact,
									country: billToCountry ?? accountJson.billToContact.country,
								},
								soldToContact: {
									...accountJson.soldToContact,
									country: soldToCountry ?? accountJson.soldToContact.country,
								},
								metrics: { ...accountJson.metrics, currency: accountCurrency },
								billingAndPayment: {
									...accountJson.billingAndPayment,
									paymentGateway,
								},
							},
				);
			}
			if (path === '/v1/action/query') {
				const query = z.object({ queryString: z.string() }).parse(body);
				return jsonResponse({
					done: true,
					records: query.queryString.startsWith(
						'select Id, InvoiceId, ChargeDate',
					)
						? subscriptionInvoiceItems
						: query.queryString.startsWith('SELECT ServiceStartDate')
							? invoiceItems
							: [...query.queryString.matchAll(/Id = '([^']+)'/g)].map(
									([, Id]) => ({
										Id,
										Amount: invoiceAmount,
										InvoiceDate:
											Id === undefined
												? invoiceDate
												: (invoiceDatesById[Id] ?? invoiceDate),
										Balance: Id && unpaidInvoiceIds.includes(Id) ? balance : 0,
									}),
								),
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

	it('cancels a contribution paused by a 100% discount using the main plan paid-through date', async () => {
		subscription = withPauseDiscount(subscription);
		expect((await cancel()).status).toBe(200);
		expect(logger.getMessage('test', 'execute')).toContain(
			'A-S12345678 Contributor Annual ',
		);
		expect(currentSegmentReads).toBe(1);
		expectCancellationDate('2024-07-01');
		expect(sendEmail).toHaveBeenCalledTimes(1);
		expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
	});

	it.each([
		'no plans',
		'no charge segments',
		'charges ending today',
		'a future S+ plan',
		'only the discarded holiday credit',
	])('cancels today when the current segment has %s', async (scenario) => {
		if (scenario === 'no plans') {
			subscription.ratePlans = [];
		} else if (scenario === 'no charge segments') {
			subscription.ratePlans = subscription.ratePlans.map((plan) => ({
				...plan,
				ratePlanCharges: [],
			}));
		} else if (scenario === 'charges ending today') {
			for (const { ratePlanCharges } of subscription.ratePlans) {
				for (const charge of ratePlanCharges) {
					charge.effectiveEndDate = new Date('2024-06-10');
				}
			}
		} else if (scenario === 'only the discarded holiday credit') {
			subscription.ratePlans = zuoraSubscriptionSchema
				.parse(legacyHolidayCreditJson)
				.ratePlans.filter(({ productName }) => productName === 'Discounts');
			for (const { ratePlanCharges } of subscription.ratePlans) {
				for (const charge of ratePlanCharges) {
					charge.effectiveStartDate = new Date('2024-06-01');
					charge.effectiveEndDate = new Date('2024-07-01');
				}
			}
		} else {
			subscription = zuoraSubscriptionSchema.parse(supporterPlusJson);
			for (const charge of subscription.ratePlans.flatMap(
				(plan) => plan.ratePlanCharges,
			)) {
				charge.effectiveStartDate = new Date('2024-07-10');
			}
		}
		balance = 10;
		const response = await cancel();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			type: 'immediate',
			willRefund: false,
		});
		expectCancellationDate('2024-06-10');
		expect(currentSegmentReads).toBe(1);
		expect(calls.some(({ path }) => path === '/v1/action/query')).toBe(false);
		expect(
			sendEmail.mock.calls[0]?.[0].To.ContactAttributes.SubscriberAttributes,
		).toMatchObject({ product_type: 'Subscription' });
		expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
	});

	it.each(['discount', 'unrecognised product'])(
		'returns 500 on preview and execute for current charges from only a %s',
		async (scenario) => {
			if (scenario === 'discount') {
				subscription.ratePlans = withPauseDiscount(
					subscription,
				).ratePlans.filter(({ productName }) => productName === 'Discounts');
			} else {
				subscription.ratePlans = [unrecognisedPlan(subscription)];
			}

			expect((await preview()).status).toBe(500);
			expect((await cancel()).status).toBe(500);
			expect(errorLog).toHaveBeenLastCalledWith(
				'API request failed',
				new Error(
					'Subscription has current charges but no recognised main product',
				),
			);
			expect(calls).toHaveLength(4);
			expect(calls.every(({ method }) => method === 'GET')).toBe(true);
			expect(sendEmail).not.toHaveBeenCalled();
			expect(publishCancellationEvent).not.toHaveBeenCalled();
		},
	);

	it('uses the RC paid-through date even with an additional unrecognised current plan', async () => {
		subscription.ratePlans.push(unrecognisedPlan(subscription));

		expect((await preview()).status).toBe(200);
		expect((await cancel()).status).toBe(200);
		expectCancellationDate('2024-07-01');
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
					path: '/v1/subscriptions/A-S12345678',
					method: 'PUT',
					body: {
						CancellationReason__c: 'Customer',
						UserCancellationReason__c: 'mma_other',
					},
				},
				{
					path: `/v1/accounts/${subscription.accountNumber}`,
					method: 'PUT',
					body: { autoPay: false },
				},
			]);
			expectCancellationDate('2024-07-01');
			expect(
				calls.find(({ path }) => path === '/v1/orders')?.body,
			).toMatchObject({
				orderDate: '2024-06-10',
				processingOptions: { runBilling: false, collectPayment: false },
			});
			const orderIndex = calls.findIndex(({ path }) => path === '/v1/orders');
			const autoPayIndex = calls.findIndex(
				({ path, method }) =>
					path === `/v1/accounts/${subscription.accountNumber}` &&
					method === 'PUT',
			);
			expect(autoPayIndex).toBeGreaterThan(orderIndex);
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

	it.each([true, false])(
		'starts the workflow for a product-rule backdate (refund due: %s)',
		async (willRefund) => {
			jest
				.spyOn(cancellationCatalog, 'getCancellationDecision')
				.mockReturnValue({
					customerOutcome: { type: 'immediate', willRefund },
					zuoraTiming: {
						type: 'backdate',
						effectiveDate: dayjs('2024-06-01'),
					},
					emailProductType: 'Contribution',
				});

			expect((await cancel()).status).toBe(200);
			expectCancellationDate('2024-06-01');
			expect(calls.some(({ path }) => path === '/v1/action/query')).toBe(false);
			expect(startRefundWorkflow).toHaveBeenCalledWith(
				expect.objectContaining({
					cancellationOrderNumber: 'O-123',
					cancellationBillingDate: '2024-06-10',
					refundDue: willRefund,
				}),
				{ product: 'Contribution', trigger: 'Backdate-Product' },
			);
		},
	);

	it('backdates outstanding debt without a grace period or a date in the email', async () => {
		balance = 10;
		paymentGateway = 'GoCardless';
		now.mockReturnValue(dayjs('2024-06-02'));
		expect((await cancel()).status).toBe(200);
		expect(currentSegmentReads).toBe(1);
		expectCancellationDate('2024-06-01');
		expect(startRefundWorkflow).toHaveBeenCalledTimes(1);
		expect(startRefundWorkflow).toHaveBeenCalledWith(
			{
				subscriptionNumber: 'A-S12345678',
				accountNumber: subscription.accountNumber,
				cancellationOrderNumber: 'O-123',
				cancellationBillingDate: '2024-06-02',
				cancellationEffectiveDate: '2024-06-01',
				refundDue: false,
			},
			{ product: 'Contribution', trigger: 'Backdate-PaymentFailure' },
		);
		expect(sendEmail).toHaveBeenCalledTimes(1);
		expect(
			sendEmail.mock.calls[0]?.[0].To.ContactAttributes.SubscriberAttributes,
		).not.toHaveProperty('cancellation_effective_date');
	});

	it.each([
		{ gateway: 'GoCardless', date: '2024-05-12', starts: true },
		{
			gateway: 'Stripe Bank Transfer - GNM Membership',
			date: '2024-06-01',
			starts: true,
		},
		{ gateway: 'GoCardless', date: '2024-05-11', starts: false },
		{ gateway: 'PayPal Express', date: '2024-06-01', starts: false },
	] as const)(
		'checks recent paid RC invoices for $gateway on $date',
		async ({ gateway, date, starts }) => {
			paymentGateway = gateway;
			invoiceDate = date;
			expect((await cancel()).status).toBe(200);
			expectCancellationDate('2024-07-01');
			expect(
				calls.filter(({ path }) => path === '/v1/action/query'),
			).toHaveLength(2);
			expect(calls.some(({ path }) => path.includes('payment'))).toBe(false);
			if (starts) {
				expect(startRefundWorkflow).toHaveBeenCalledWith(
					expect.objectContaining({
						refundDue: false,
						cancellationBillingDate: '2024-06-10',
					}),
					{ product: 'Contribution', trigger: 'Check-DirectDebit' },
				);
			} else {
				expect(startRefundWorkflow).not.toHaveBeenCalled();
			}
		},
	);

	it('attempts the other follow-ups even if workflow start fails', async () => {
		balance = 10;
		startRefundWorkflow.mockRejectedValue(new Error('Workflow unavailable'));
		expect((await cancel()).status).toBe(500);
		expectCancellationDate('2024-06-01');
		expect(startRefundWorkflow).toHaveBeenCalledTimes(1);
		expect(sendEmail).toHaveBeenCalledTimes(1);
		expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
		expect(
			calls.some(
				({ path, method }) =>
					path.startsWith('/v1/accounts/') && method === 'PUT',
			),
		).toBe(true);
	});

	it('uses the earliest matching unpaid service start even without a paid-through date', async () => {
		balance = 10;
		for (const plan of subscription.ratePlans) {
			for (const charge of plan.ratePlanCharges) {
				charge.chargedThroughDate = null;
			}
		}
		invoiceItems.push({
			InvoiceId: 'invoice-1',
			ServiceStartDate: '2024-05-01',
		});
		expect((await cancel()).status).toBe(200);
		expect(currentSegmentReads).toBe(1);
		expectCancellationDate('2024-05-01');
	});

	it('backdates RC to the earliest consecutive unpaid invoice', async () => {
		balance = 10;
		unpaidInvoiceIds.push('invoice-2');
		subscriptionInvoiceItems.push(
			invoiceItem('invoice-2', '2024-05-01T00:00:00'),
		);

		invoiceItems = [{ InvoiceId: 'invoice-2', ServiceStartDate: '2024-05-01' }];
		expect((await cancel()).status).toBe(200);
		expectCancellationDate('2024-05-01');
		expect(
			calls.filter(({ path }) => path === '/v1/action/query'),
		).toHaveLength(3);
	});

	it('does not backdate in preview or execute for a latest unpaid invoice outside the 40-day window', async () => {
		subscription = supporterPlusPreviewSubscription({
			lastPlanAddedDate: '2024-05-01',
			chargedThroughDate: '2024-07-01',
		});
		balance = 10;
		invoiceDate = '2024-05-01';
		subscriptionInvoiceItems = [
			invoiceItem('invoice-1', '2024-05-01T00:00:00'),
		];
		invoiceItems = [{ InvoiceId: 'invoice-1', ServiceStartDate: '2024-05-01' }];

		const expected = { type: 'scheduled', accessEndDate: '2024-07-01' };
		const previewResponse = await preview();
		expect(previewResponse.status).toBe(200);
		expect(await previewResponse.json()).toEqual(expected);

		const cancelResponse = await cancel();
		expect(cancelResponse.status).toBe(200);
		expect(await cancelResponse.json()).toEqual(expected);
		expectCancellationDate('2024-07-01');
		expect(startRefundWorkflow).not.toHaveBeenCalled();
	});

	it('uses charged-through date when the whole invoice nets to zero', async () => {
		invoiceAmount = 0;
		subscriptionInvoiceItems.push(
			invoiceItem('invoice-1', '2024-06-01T00:00:00', -10),
		);
		expect((await cancel()).status).toBe(200);
		expect(currentSegmentReads).toBe(1);
		expectCancellationDate('2024-07-01');
		expect(startRefundWorkflow).not.toHaveBeenCalled();
		expect(
			calls.filter(({ path }) => path === '/v1/action/query'),
		).toHaveLength(2);
	});

	it('propagates a failed current-segment read without mutations or notifications', async () => {
		failurePath = '/v1/subscriptions/A-S12345678';
		failureMethod = 'GET';
		expect((await cancel()).status).toBe(500);
		expect(calls).toHaveLength(1);
		expect(sendEmail).not.toHaveBeenCalled();
		expect(publishCancellationEvent).not.toHaveBeenCalled();
	});

	it('cancels Ad Lite without writing a user cancellation reason when omitted', async () => {
		subscription = digitalSubscription({
			productKey: 'GuardianAdLite',
			acquisitionDate: '2024-05-26',
			lastPlanAddedDate: '2024-05-26',
		});
		expect((await cancel({})).status).toBe(200);
		expect(
			calls.find(
				({ path, method }) =>
					path === '/v1/subscriptions/A-S12345678' && method === 'PUT',
			)?.body,
		).toEqual({ CancellationReason__c: 'Customer' });
		expectCancellationDate('2024-07-01');
	});

	it.each(['GuardianAdLite', 'DigitalSubscription'] as const)(
		'cancels a %s trial with no current plan without requiring a reason',
		async (productKey) => {
			subscription = digitalSubscription({
				productKey,
				acquisitionDate: '2024-05-27',
				acceptanceDate: '2024-06-11',
				lastPlanAddedDate: '2024-05-27',
			});
			const response = await cancel({});
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				type: 'immediate',
				willRefund: false,
			});
			expect(
				calls.find(
					({ path, method }) =>
						path === '/v1/subscriptions/A-S12345678' && method === 'PUT',
				)?.body,
			).toEqual({ CancellationReason__c: 'Customer' });
			expectCancellationDate('2024-06-10');
		},
	);

	it('requires a reason for a current Recurring Contribution before invoice lookups or writes', async () => {
		const response = await cancel({});
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			message: 'Cancellation reason is required',
		});
		expect(calls.map(({ method }) => method)).toEqual(['GET', 'GET']);
		expect(sendEmail).not.toHaveBeenCalled();
		expect(publishCancellationEvent).not.toHaveBeenCalled();
	});

	it.each([{ reason: null }, { reason: '' }, { reason: '  ' }])(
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
		const response = await cancel(undefined, '12345');
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			message: 'Subscription does not belong to identity ID 12345',
		});
		expect(convert).not.toHaveBeenCalled();
		expect(calls.every(({ method }) => method === 'GET')).toBe(true);
		expect(sendEmail).not.toHaveBeenCalled();
		expect(publishCancellationEvent).not.toHaveBeenCalled();
	});

	it.each([undefined, false, true])(
		'preserves existing S+ cooling-off with applyDmccaRules=%s',
		async (applyDmccaRules) => {
			billToCountry = 'United Kingdom';
			subscription = supporterPlusPreviewSubscription({
				lastPlanAddedDate: '2024-05-27',
				chargedThroughDate: null,
			});
			subscription.contractEffectiveDate = new Date('2024-05-27');
			subscription.customerAcceptanceDate = new Date('2024-05-27');
			const previewResponse = await preview(undefined, applyDmccaRules);
			expect(previewResponse.status).toBe(200);
			expect(await previewResponse.json()).toEqual({
				type: 'immediate',
				willRefund: true,
			});
			const response = await cancel({ reason: 'mma_other', applyDmccaRules });
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual({
				type: 'immediate',
				willRefund: true,
			});
			expectCancellationDate('2024-05-27');
			expect(calls.some(({ path }) => path === '/v1/action/query')).toBe(false);
			expect(startRefundWorkflow).toHaveBeenCalledWith(
				expect.objectContaining({
					cancellationOrderNumber: 'O-123',
					cancellationBillingDate: '2024-06-10',
					cancellationEffectiveDate: '2024-05-27',
					refundDue: true,
				}),
				{ product: 'SupporterPlus', trigger: 'Backdate-Product' },
			);
			const attributes =
				sendEmail.mock.calls[0]?.[0].To.ContactAttributes.SubscriberAttributes;
			expect(attributes).toMatchObject({ product_type: 'Supporter Plus' });
			expect(attributes).not.toHaveProperty('cancellation_effective_date');
			expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
		},
	);

	it.each([
		[undefined, '2024-05-01', '2024-07-01'],
		[false, '2024-05-01', '2024-07-01'],
		[true, '2024-05-01', '2024-05-28'],
		[true, '2024-05-27', '2024-05-27'],
	])(
		'handles first-payment cooling-off with applyDmccaRules=%s and plan added on %s',
		async (applyDmccaRules, lastPlanAddedDate, effectiveDate) => {
			billToCountry = 'United Kingdom';
			subscription = supporterPlusPreviewSubscription({
				lastPlanAddedDate,
				chargedThroughDate: '2024-07-01',
			});
			subscription.contractEffectiveDate = new Date('2024-05-01');
			subscription.customerAcceptanceDate = new Date('2024-05-28');
			subscriptionInvoiceItems = [];

			const outcome = applyDmccaRules
				? { type: 'immediate', willRefund: true }
				: { type: 'scheduled', accessEndDate: '2024-07-01' };
			const previewResponse = await preview(undefined, applyDmccaRules);
			expect(previewResponse.status).toBe(200);
			expect(await previewResponse.json()).toEqual(outcome);

			const response = await cancel({ reason: 'mma_other', applyDmccaRules });
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(outcome);
			expectCancellationDate(effectiveDate);
			if (applyDmccaRules) {
				expect(calls.some(({ path }) => path === '/v1/action/query')).toBe(
					false,
				);
			}
		},
	);

	it.each([
		{
			billing: 'United Kingdom',
			delivery: 'United States',
			applyDmccaRules: true,
			willRefund: true,
		},
		{
			billing: 'United Kingdom',
			delivery: 'US',
			applyDmccaRules: true,
			willRefund: false,
			offerEnded: false,
		},
		{
			billing: 'US',
			delivery: 'United Kingdom',
			applyDmccaRules: true,
			willRefund: true,
		},
		{
			billing: 'US',
			delivery: 'CA',
			currency: 'EUR',
			applyDmccaRules: true,
			willRefund: false,
		},
		{
			billing: 'US',
			delivery: 'CA',
			currency: 'GBP',
			applyDmccaRules: true,
			willRefund: true,
		},
		{
			billing: 'United Kingdom',
			delivery: 'US',
			applyDmccaRules: false,
			willRefund: false,
		},
		{
			billing: 'United Kingdom',
			delivery: 'US',
			applyDmccaRules: undefined,
			willRefund: false,
		},
	])(
		'applies S+ offer expiry with applyDmccaRules=$applyDmccaRules ($billing/$delivery, refund=$willRefund)',
		async ({
			billing,
			delivery,
			currency = accountJson.metrics.currency,
			applyDmccaRules,
			willRefund,
			offerEnded = true,
		}) => {
			billToCountry = billing;
			soldToCountry = delivery;
			accountCurrency = currency;
			paymentGateway = 'PayPal Express';
			subscription = supporterPlusPreviewSubscription({
				lastPlanAddedDate: '2024-01-01',
				chargedThroughDate: '2024-07-01',
			});
			const previousCharge = invoiceItem('previous', '2024-05-01', 10, {
				ServiceStartDate: '2024-05-01',
				ServiceEndDate: '2024-05-31',
				ProductName: 'Supporter Plus',
			});
			const currentCharge = invoiceItem('invoice-1', '2024-06-01', 10, {
				ServiceStartDate: '2024-06-01',
				ServiceEndDate: '2024-06-30',
				ProductName: 'Supporter Plus',
			});
			const discount = (charge: typeof previousCharge) => ({
				...charge,
				Id: `${charge.Id}-discount`,
				ProductName: 'Discounts',
				ChargeAmount: -5,
				AppliedToInvoiceItemId: charge.Id,
			});
			invoiceDatesById = { previous: '2024-05-01' };
			subscriptionInvoiceItems = [
				previousCharge,
				discount(previousCharge),
				currentCharge,
				...(!offerEnded ? [discount(currentCharge)] : []),
			];
			const outcome = willRefund
				? { type: 'immediate', willRefund: true }
				: { type: 'scheduled', accessEndDate: '2024-07-01' };
			const previewResponse = await preview(undefined, applyDmccaRules);
			expect(previewResponse.status).toBe(200);
			expect(await previewResponse.json()).toEqual(outcome);
			expect(
				calls.filter(({ path }) => path === '/v1/action/query'),
			).toHaveLength(2);
			expect(
				calls.every(
					({ path, method }) => method === 'GET' || path === '/v1/action/query',
				),
			).toBe(true);

			const executeResponse = await cancel({
				reason: 'mma_other',
				applyDmccaRules,
			});
			expect(executeResponse.status).toBe(200);
			expect(await executeResponse.json()).toEqual(outcome);
			expectCancellationDate(willRefund ? '2024-06-01' : '2024-07-01');
			expect(
				calls.filter(({ path }) => path === '/v1/action/query'),
			).toHaveLength(4);
			expect(currentSegmentReads).toBe(2);
			expect(
				calls.filter(
					({ path, method }) =>
						path === '/v1/subscriptions/A-S12345678' && method === 'GET',
				),
			).toHaveLength(2);
			if (willRefund) {
				expect(startRefundWorkflow).toHaveBeenCalledWith(
					expect.objectContaining({
						cancellationEffectiveDate: '2024-06-01',
						refundDue: true,
					}),
					{ product: 'SupporterPlus', trigger: 'Backdate-Product' },
				);
			} else {
				expect(startRefundWorkflow).not.toHaveBeenCalled();
			}
		},
	);

	it('returns 500 for an unresolved S+ discount link before writing a cancellation', async () => {
		billToCountry = 'United Kingdom';
		subscription = supporterPlusPreviewSubscription({
			lastPlanAddedDate: '2024-01-01',
			chargedThroughDate: '2024-07-01',
		});
		invoiceDatesById = { previous: '2024-05-01' };
		const previousCharge = invoiceItem('previous', '2024-05-01', 10, {
			ServiceStartDate: '2024-05-01',
			ServiceEndDate: '2024-05-31',
			ProductName: 'Supporter Plus',
		});
		subscriptionInvoiceItems = [
			previousCharge,
			{
				...previousCharge,
				Id: `${previousCharge.Id}-discount`,
				ProductName: 'Discounts',
				ChargeAmount: -5,
				AppliedToInvoiceItemId: 'missing-invoice-item',
			},
			invoiceItem('invoice-1', '2024-06-01', 10, {
				ServiceStartDate: '2024-06-01',
				ServiceEndDate: '2024-06-30',
				ProductName: 'Supporter Plus',
			}),
		];

		const legacyPreview = await preview(undefined, false);
		expect(legacyPreview.status).toBe(200);
		expect(await legacyPreview.json()).toEqual({
			type: 'scheduled',
			accessEndDate: '2024-07-01',
		});
		expect((await preview(undefined, true)).status).toBe(500);
		expect(
			(await cancel({ reason: 'mma_other', applyDmccaRules: true })).status,
		).toBe(500);
		expect(
			calls.every(
				({ method, path }) => method === 'GET' || path === '/v1/action/query',
			),
		).toBe(true);
	});

	it.each([
		{ variant: 'Annual', firstPayment: false, willRefund: true },
		{ variant: 'OneYearStudent', firstPayment: false, willRefund: false },
		{ variant: 'OneYearStudent', firstPayment: true, willRefund: true },
	] as const)(
		'previews S+ $variant cooling-off (first payment: $firstPayment, refund: $willRefund)',
		async ({ variant, firstPayment, willRefund }) => {
			billToCountry = 'United Kingdom';
			subscription = supporterPlusPreviewSubscription({
				lastPlanAddedDate: firstPayment ? null : '2023-06-01',
				chargedThroughDate: '2025-06-01',
			});
			subscription.customerAcceptanceDate = new Date(
				firstPayment ? '2024-06-10' : '2023-06-01',
			);
			const source = getIfDefined(
				subscription.ratePlans.find(
					({ productName }) => productName === 'Supporter Plus',
				),
				'Missing S+ plan',
			);
			const product = getIfDefined(
				catalog.products.find(({ name }) => name === 'Supporter Plus'),
				'Missing S+ product',
			);
			const ratePlan = getIfDefined(
				product.productRatePlans.find(
					({ id }) => id === productCatalog.SupporterPlus.ratePlans[variant].id,
				),
				'Missing catalogue rate plan',
			);
			const template = getIfDefined(
				source.ratePlanCharges[0],
				'Missing S+ charge',
			);
			subscription.ratePlans = [
				{
					...source,
					productRatePlanId: ratePlan.id,
					ratePlanName: ratePlan.name,
					ratePlanCharges: ratePlan.productRatePlanCharges.map((charge) => ({
						...template,
						id: charge.id,
						productRatePlanChargeId: charge.id,
						name: charge.name,
						billingPeriod: 'Annual',
						chargedThroughDate: new Date('2025-06-01'),
					})),
				},
			];
			invoiceDatesById = { previous: '2023-06-01' };
			subscriptionInvoiceItems = [
				invoiceItem('previous', '2023-06-01', 10, {
					ServiceStartDate: '2023-06-01',
					ServiceEndDate: '2024-05-31',
					ProductName: 'Supporter Plus',
				}),
				invoiceItem('invoice-1', '2024-06-01', 10, {
					ServiceStartDate: '2024-06-01',
					ServiceEndDate: '2025-05-31',
					ProductName: 'Supporter Plus',
				}),
			];

			const response = await preview(undefined, true);
			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(
				willRefund
					? { type: 'immediate', willRefund: true }
					: { type: 'scheduled', accessEndDate: '2025-06-01' },
			);
			expect(
				calls.filter(({ path }) => path === '/v1/action/query'),
			).toHaveLength(firstPayment ? 0 : 2);
			expect(
				calls.filter(({ path }) => path.startsWith('/v1/subscriptions/')),
			).toHaveLength(1);
		},
	);

	it.each([
		{
			scenario: 'day 14 on day-0 billing',
			fixture: {
				acquisitionDate: '2024-05-27',
				lastPlanAddedDate: '2024-05-27',
				ratePlanKey: 'MonthlyTaxExclusive',
			},
			outcome: { type: 'immediate', willRefund: true },
			cancellationDate: '2024-05-27',
			invoiceQueries: 0,
		},
		{
			scenario: 'day-0 billing without a stored plan-added date',
			fixture: { acquisitionDate: '2024-05-27' },
			outcome: { type: 'scheduled', accessEndDate: '2024-07-01' },
			cancellationDate: '2024-07-01',
			invoiceQueries: 2,
		},
		{
			scenario: 'Ad-Lite on day 14 of day-0 billing',
			fixture: {
				productKey: 'GuardianAdLite',
				acquisitionDate: '2024-05-27',
				lastPlanAddedDate: '2024-05-27',
			},
			outcome: { type: 'immediate', willRefund: true },
			cancellationDate: '2024-05-27',
			invoiceQueries: 0,
		},
		{
			scenario: 'Ad-Lite on day 15 of day-0 billing',
			fixture: {
				productKey: 'GuardianAdLite',
				acquisitionDate: '2024-05-26',
				lastPlanAddedDate: '2024-05-26',
			},
			outcome: { type: 'scheduled', accessEndDate: '2024-07-01' },
			cancellationDate: '2024-07-01',
			invoiceQueries: 2,
		},
		{
			scenario: 'Ad-Lite on day 14 of an unbilled trial',
			fixture: {
				productKey: 'GuardianAdLite',
				acquisitionDate: '2024-05-27',
				acceptanceDate: '2024-06-11',
				lastPlanAddedDate: '2024-05-27',
			},
			outcome: { type: 'immediate', willRefund: false },
			cancellationDate: '2024-06-10',
			invoiceQueries: 0,
		},
		{
			scenario: 'Ad-Lite on the first bill after a trial',
			fixture: {
				productKey: 'GuardianAdLite',
				acquisitionDate: '2024-05-26',
				acceptanceDate: '2024-06-10',
				lastPlanAddedDate: '2024-05-26',
			},
			outcome: { type: 'scheduled', accessEndDate: '2024-07-01' },
			cancellationDate: '2024-07-01',
			invoiceQueries: 2,
		},
		{
			scenario: 'day 15 on day-0 billing',
			fixture: {
				acquisitionDate: '2024-05-26',
				lastPlanAddedDate: '2024-05-26',
			},
			outcome: { type: 'scheduled', accessEndDate: '2024-07-01' },
			cancellationDate: '2024-07-01',
			invoiceQueries: 2,
		},
		{
			scenario: 'a future plan-added date on a current plan',
			fixture: {
				acquisitionDate: '2024-06-01',
				lastPlanAddedDate: '2024-06-11',
			},
			outcome: { type: 'scheduled', accessEndDate: '2024-07-01' },
			cancellationDate: '2024-07-01',
			invoiceQueries: 2,
		},
		{
			scenario: 'an unbilled trial without current charges',
			fixture: {
				acquisitionDate: '2024-06-01',
				acceptanceDate: '2024-06-17',
				lastPlanAddedDate: '2024-06-01',
			},
			outcome: { type: 'immediate', willRefund: false },
			cancellationDate: '2024-06-10',
			invoiceQueries: 0,
		},
		{
			scenario: 'the first charge after a trial',
			fixture: {
				acquisitionDate: '2024-05-25',
				acceptanceDate: '2024-06-10',
				lastPlanAddedDate: '2024-05-25',
			},
			outcome: { type: 'scheduled', accessEndDate: '2024-07-01' },
			cancellationDate: '2024-07-01',
			invoiceQueries: 2,
		},
		{
			scenario: 'an open window recorded by the old tier switch',
			fixture: {
				acquisitionDate: '2024-01-01',
				chargeStart: '2024-06-04',
				lastPlanAddedDate: '2024-06-04',
			},
			outcome: { type: 'immediate', willRefund: true },
			cancellationDate: '2024-06-04',
			invoiceQueries: 0,
		},
		{
			scenario: 'a tier switch preserving an earlier open window',
			fixture: {
				acquisitionDate: '2024-05-27',
				chargeStart: '2024-06-04',
				lastPlanAddedDate: '2024-05-27',
			},
			outcome: { type: 'immediate', willRefund: true },
			cancellationDate: '2024-05-27',
			invoiceQueries: 0,
		},
		{
			scenario: 'a tier switch that does not renew an expired window',
			fixture: {
				acquisitionDate: '2024-01-01',
				chargeStart: '2024-06-04',
				lastPlanAddedDate: '2024-01-01',
			},
			outcome: { type: 'scheduled', accessEndDate: '2024-07-01' },
			cancellationDate: '2024-07-01',
			invoiceQueries: 2,
		},
	] as const)(
		'preserves existing non-S+ digital cancellation for $scenario',
		async ({ fixture, outcome, cancellationDate, invoiceQueries }) => {
			subscription = digitalSubscription(fixture);
			const product =
				'productKey' in fixture ? fixture.productKey : 'DigitalSubscription';
			paymentGateway = 'PayPal Express';
			billToCountry = 'United Kingdom';

			const prediction = await preview(undefined, false);
			expect(prediction.status).toBe(200);
			expect(await prediction.json()).toEqual(outcome);
			expect(calls).toHaveLength(2 + invoiceQueries);
			expect(
				calls.every(
					({ method, path }) => method === 'GET' || path === '/v1/action/query',
				),
			).toBe(true);

			const result = await cancel();
			expect(result.status).toBe(200);
			expect(await result.json()).toEqual(outcome);
			expectCancellationDate(cancellationDate);
			expect(currentSegmentReads).toBe(2);
			expect(
				calls.filter(({ path }) => path === '/v1/action/query'),
			).toHaveLength(2 * invoiceQueries);
			if (outcome.type === 'immediate' && outcome.willRefund) {
				expect(startRefundWorkflow).toHaveBeenCalledWith(
					expect.objectContaining({
						cancellationEffectiveDate: cancellationDate,
						refundDue: true,
					}),
					{ product, trigger: 'Backdate-Product' },
				);
			} else {
				expect(startRefundWorkflow).not.toHaveBeenCalled();
			}
			expect(
				sendEmail.mock.calls[0]?.[0].To.ContactAttributes.SubscriberAttributes,
			).toMatchObject({
				product_type:
					outcome.type === 'immediate' && !outcome.willRefund
						? 'Subscription'
						: product === 'GuardianAdLite'
							? 'Guardian Ad-Lite'
							: 'Digital Plus',
			});
			expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
		},
	);

	it('cancels immediately without a refund when DMCCA is requested with no current plan', async () => {
		subscription.ratePlans = [];
		const expected = { type: 'immediate', willRefund: false };

		const prediction = await preview(undefined, true);
		expect(prediction.status).toBe(200);
		expect(await prediction.json()).toEqual(expected);

		const result = await cancel({ reason: 'mma_other', applyDmccaRules: true });
		expect(result.status).toBe(200);
		expect(await result.json()).toEqual(expected);
		expectCancellationDate('2024-06-10');
		expect(calls.some(({ path }) => path === '/v1/action/query')).toBe(false);
		expect(startRefundWorkflow).not.toHaveBeenCalled();
	});

	it('rejects DMCCA opt-in for Ad Lite without invoice reads or writes', async () => {
		subscription = digitalSubscription({
			productKey: 'GuardianAdLite',
			acquisitionDate: '2024-05-27',
			lastPlanAddedDate: '2024-05-27',
		});
		const expected = {
			message: 'DMCCA rules are not supported for GuardianAdLite',
		};
		const prediction = await preview(undefined, true);
		expect(prediction.status).toBe(400);
		expect(await prediction.json()).toEqual(expected);
		const result = await cancel({
			reason: 'mma_other',
			applyDmccaRules: true,
		});
		expect(result.status).toBe(400);
		expect(await result.json()).toEqual(expected);
		expect(calls.map(({ method }) => method)).toEqual([
			'GET',
			'GET',
			'GET',
			'GET',
		]);
		expect(startRefundWorkflow).not.toHaveBeenCalled();
	});

	it.each([
		{
			acceptanceDate: '2024-06-11',
			outcome: { type: 'immediate', willRefund: false },
			cancellationDate: '2024-06-10',
		},
		{
			acceptanceDate: '2024-06-10',
			outcome: { type: 'immediate', willRefund: true },
			cancellationDate: '2024-06-10',
		},
		{
			acceptanceDate: '2024-05-27',
			outcome: { type: 'immediate', willRefund: true },
			cancellationDate: '2024-05-27',
		},
		{
			acceptanceDate: '2024-05-26',
			outcome: { type: 'scheduled', accessEndDate: '2024-07-01' },
			cancellationDate: '2024-07-01',
		},
	])(
		'uses Digital Plus acceptance date $acceptanceDate for the first-payment window without a previous invoice',
		async ({ acceptanceDate, outcome, cancellationDate }) => {
			billToCountry = 'United Kingdom';
			paymentGateway = 'PayPal Express';
			subscription = digitalSubscription({
				acquisitionDate: '2024-05-11',
				lastPlanAddedDate: '2024-05-11',
				acceptanceDate,
			});
			subscriptionInvoiceItems =
				acceptanceDate === '2024-06-11'
					? []
					: [invoiceItem('invoice-1', acceptanceDate)];
			const prediction = await preview(undefined, true);
			expect(prediction.status).toBe(200);
			expect(await prediction.json()).toEqual(outcome);
			const result = await cancel({
				reason: 'mma_other',
				applyDmccaRules: true,
			});
			expect(result.status).toBe(200);
			expect(await result.json()).toEqual(outcome);
			expectCancellationDate(cancellationDate);
			expect(calls.some(({ path }) => path === '/v1/action/query')).toBe(
				outcome.type === 'scheduled',
			);
			if (outcome.willRefund) {
				expect(startRefundWorkflow).toHaveBeenCalledWith(
					expect.objectContaining({
						cancellationEffectiveDate: cancellationDate,
						refundDue: true,
					}),
					{ product: 'DigitalSubscription', trigger: 'Backdate-Product' },
				);
			} else {
				expect(startRefundWorkflow).not.toHaveBeenCalled();
			}
		},
	);

	it.each([
		{
			event: 'offer expiry',
			billing: 'United Kingdom',
			flag: true,
			refund: true,
		},
		{
			event: 'offer expiry',
			billing: 'United Kingdom',
			flag: false,
			refund: false,
		},
		{ event: 'offer expiry', billing: 'US', flag: true, refund: false },
		{
			event: 'annual renewal',
			billing: 'United Kingdom',
			flag: true,
			refund: true,
		},
		{
			event: 'S+ to D+ switch',
			billing: 'United Kingdom',
			flag: true,
			refund: false,
		},
	])(
		'handles Digital Plus $event with billing country $billing and opt-in $flag',
		async ({ event, billing, flag, refund }) => {
			billToCountry = billing;
			paymentGateway = 'PayPal Express';
			const annual = event === 'annual renewal';
			const switched = event === 'S+ to D+ switch';
			const paidThrough = annual ? '2025-06-01' : '2024-07-01';
			const previousStart = annual ? '2023-06-01' : '2024-05-01';
			subscription = digitalSubscription({
				acquisitionDate: annual ? '2023-06-01' : '2024-01-01',
				lastPlanAddedDate: annual ? '2023-06-01' : '2024-01-01',
				chargeStart: switched ? '2024-06-01' : undefined,
				ratePlanKey: annual ? 'Annual' : 'Monthly',
				chargedThroughDate: paidThrough,
			});
			const previous = invoiceItem('previous', previousStart, 10, {
				ServiceStartDate: previousStart,
				ServiceEndDate: '2024-05-31',
				ProductName: switched ? 'Supporter Plus' : 'Digital Pack',
			});
			invoiceDatesById = { previous: previousStart };
			subscriptionInvoiceItems = [
				previous,
				...(!annual
					? [
							{
								...previous,
								Id: `${previous.Id}-discount`,
								ProductName: 'Discounts',
								ChargeAmount: -5,
								AppliedToInvoiceItemId: previous.Id,
							},
						]
					: []),
				invoiceItem('invoice-1', '2024-06-01', 10, {
					ServiceStartDate: '2024-06-01',
					ServiceEndDate: annual ? '2025-05-31' : '2024-06-30',
					ProductName: 'Digital Pack',
				}),
			];
			const outcome = refund
				? { type: 'immediate', willRefund: true }
				: { type: 'scheduled', accessEndDate: paidThrough };
			const prediction = await preview(undefined, flag);
			expect(prediction.status).toBe(200);
			expect(await prediction.json()).toEqual(outcome);
			const result = await cancel({
				reason: 'mma_other',
				applyDmccaRules: flag,
			});
			expect(result.status).toBe(200);
			expect(await result.json()).toEqual(outcome);
			expectCancellationDate(refund ? '2024-06-01' : paidThrough);
			if (refund) {
				expect(startRefundWorkflow).toHaveBeenCalledWith(
					expect.objectContaining({
						cancellationEffectiveDate: '2024-06-01',
						refundDue: true,
					}),
					{ product: 'DigitalSubscription', trigger: 'Backdate-Product' },
				);
			} else {
				expect(startRefundWorkflow).not.toHaveBeenCalled();
			}
		},
	);

	it.each([
		{
			event: 'offer expiry',
			cancellationDay: '2024-06-10',
			flag: true,
			refund: true,
		},
		{
			event: 'annual renewal',
			cancellationDay: '2024-06-15',
			flag: true,
			refund: true,
		},
		{
			event: 'offer expiry',
			cancellationDay: '2024-06-16',
			flag: true,
			refund: false,
		},
		{
			event: 'offer expiry',
			cancellationDay: '2024-06-10',
			flag: false,
			refund: false,
		},
		{
			event: 'offer expiry',
			previousProduct: 'Contributor',
			cancellationDay: '2024-06-10',
			flag: true,
			refund: true,
		},
	])(
		'handles a prior product’s $event after switching to D+ ($cancellationDay, opt-in $flag, refund $refund)',
		async ({
			event,
			previousProduct = 'Supporter Plus',
			cancellationDay,
			flag,
			refund,
		}) => {
			now.mockReturnValue(dayjs(cancellationDay));
			billToCountry = 'United Kingdom';
			paymentGateway = 'PayPal Express';
			const annual = event === 'annual renewal';
			const priorStart = annual ? '2023-06-01' : '2024-05-01';
			const switchDate = '2024-06-04';
			const eventDate = '2024-06-01';
			const paidThrough = '2024-07-04';
			subscription = digitalSubscription({
				acquisitionDate: '2023-06-01',
				lastPlanAddedDate: '2023-06-01',
				chargeStart: switchDate,
				chargedThroughDate: paidThrough,
			});
			const previousCharge = invoiceItem('previous', priorStart, 10, {
				ServiceStartDate: priorStart,
				ServiceEndDate: '2024-05-31',
				ProductName: previousProduct,
			});
			invoiceDate = switchDate;
			invoiceDatesById = { previous: priorStart, event: eventDate };
			subscriptionInvoiceItems = [
				previousCharge,
				...(!annual
					? [
							{
								...previousCharge,
								Id: `${previousCharge.Id}-discount`,
								ProductName: 'Discounts',
								ChargeAmount: -5,
								AppliedToInvoiceItemId: previousCharge.Id,
							},
						]
					: []),
				invoiceItem('event', eventDate, 10, {
					ServiceStartDate: eventDate,
					ServiceEndDate: annual ? '2025-05-31' : '2024-06-30',
					ProductName: previousProduct,
				}),
				invoiceItem('invoice-1', switchDate, -2, {
					ServiceStartDate: switchDate,
					ServiceEndDate: annual ? '2025-05-31' : '2024-06-30',
					ProductName: previousProduct,
				}),
				invoiceItem('invoice-1', switchDate, 10, {
					ServiceStartDate: switchDate,
					ServiceEndDate: '2024-07-03',
					ProductName: 'Digital Pack',
				}),
			];
			const outcome = refund
				? { type: 'immediate', willRefund: true }
				: { type: 'scheduled', accessEndDate: paidThrough };
			const prediction = await preview(undefined, flag);
			expect(prediction.status).toBe(200);
			expect(await prediction.json()).toEqual(outcome);
			const result = await cancel({
				reason: 'mma_other',
				applyDmccaRules: flag,
			});
			expect(result.status).toBe(200);
			expect(await result.json()).toEqual(outcome);
			expectCancellationDate(refund ? eventDate : paidThrough);
			expect(
				calls.filter(({ path }) => path === '/v1/action/query'),
			).toHaveLength(4);
			if (refund) {
				expect(startRefundWorkflow).toHaveBeenCalledWith(
					expect.objectContaining({
						cancellationEffectiveDate: eventDate,
						refundDue: true,
					}),
					{ product: 'DigitalSubscription', trigger: 'Backdate-Product' },
				);
			} else {
				expect(startRefundWorkflow).not.toHaveBeenCalled();
			}
		},
	);

	it.each(
		(
			[
				{
					scenario: 'an unpaid card invoice',
					gateway: 'PayPal Express',
					amountDue: 10,
					trigger: 'Backdate-PaymentFailure',
				},
				{
					scenario: 'a recent Direct Debit invoice',
					gateway: 'GoCardless',
					amountDue: 0,
					trigger: 'Check-DirectDebit',
				},
			] as const
		).flatMap((scenario) =>
			(['DigitalSubscription', 'GuardianAdLite'] as const).map((product) => ({
				...scenario,
				product,
			})),
		),
	)(
		'uses the shared workflow for $product with $scenario',
		async ({ gateway, amountDue, trigger, product }) => {
			subscription = digitalSubscription({
				productKey: product,
				acquisitionDate: '2024-01-01',
			});
			balance = amountDue;
			paymentGateway = gateway;
			const outcome =
				amountDue > 0
					? { type: 'immediate', willRefund: false }
					: { type: 'scheduled', accessEndDate: '2024-07-01' };
			const prediction = await preview();
			expect(prediction.status).toBe(200);
			expect(await prediction.json()).toEqual(outcome);
			expect(calls).toHaveLength(4);

			const result = await cancel();
			expect(result.status).toBe(200);
			expect(await result.json()).toEqual(outcome);
			const effectiveDate = amountDue > 0 ? '2024-06-01' : '2024-07-01';
			expectCancellationDate(effectiveDate);
			expect(startRefundWorkflow).toHaveBeenCalledWith(
				expect.objectContaining({
					cancellationEffectiveDate: effectiveDate,
					refundDue: false,
				}),
				{ product, trigger },
			);
		},
	);

	it.each([false, true])(
		'does not enable fixed-term Digital Plus gifts with opt-in %s',
		async (applyDmccaRules) => {
			subscription = digitalSubscription({
				acquisitionDate: '2024-06-01',
				ratePlanKey: 'OneYearGift',
			});

			const expected = {
				message:
					'Cancellation api not supported for fixed-term Digital Plus gifts',
			};
			const prediction = await preview(undefined, applyDmccaRules);
			expect(prediction.status).toBe(400);
			expect(await prediction.json()).toEqual(expected);
			const result = await cancel({ reason: 'mma_other', applyDmccaRules });
			expect(result.status).toBe(400);
			expect(await result.json()).toEqual(expected);
			expect(calls.every(({ method }) => method === 'GET')).toBe(true);
			expect(startRefundWorkflow).not.toHaveBeenCalled();
		},
	);

	it.each([
		[
			'GuardianWeeklyDomestic',
			productCatalog.GuardianWeeklyDomestic.ratePlans.MonthlyPlus,
			'Guardian Weekly',
		],
		[
			'GuardianWeeklyRestOfWorld',
			productCatalog.GuardianWeeklyRestOfWorld.ratePlans.QuarterlyPlus,
			'Guardian Weekly',
		],
		[
			'HomeDelivery',
			productCatalog.HomeDelivery.ratePlans.Saturday,
			'Newspaper - Home Delivery',
		],
		[
			'HomeDelivery',
			productCatalog.HomeDelivery.ratePlans.Sunday,
			'Newspaper - Home Delivery',
		],
		[
			'HomeDelivery',
			productCatalog.HomeDelivery.ratePlans.Weekend,
			'Newspaper - Home Delivery',
		],
		[
			'NationalDelivery',
			productCatalog.NationalDelivery.ratePlans.Weekend,
			'Newspaper - National Delivery',
		],
		[
			'NewspaperVoucher',
			productCatalog.NewspaperVoucher.ratePlans.Weekend,
			'Newspaper - Voucher Book',
		],
		[
			'SubscriptionCard',
			productCatalog.SubscriptionCard.ratePlans.SixdayPlus,
			'Newspaper - Digital Voucher',
		],
	] as const)(
		'refunds %s on day 14 from customer acceptance without looking up invoices',
		async (product, plan, emailProductType) => {
			subscription = printSubscriptionFixture(product, plan, {
				serviceStart: '2024-05-27',
			});
			paymentGateway = 'PayPal Express';
			const outcome = { type: 'immediate', willRefund: true };

			const prediction = await preview();
			expect(prediction.status).toBe(200);
			expect(await prediction.json()).toEqual(outcome);
			const result = await cancel();
			expect(result.status).toBe(200);
			expect(await result.json()).toEqual(outcome);
			expectCancellationDate('2024-05-27');
			expect(calls.some(({ path }) => path === '/v1/action/query')).toBe(false);
			expect(startRefundWorkflow).toHaveBeenCalledWith(
				expect.objectContaining({
					cancellationEffectiveDate: '2024-05-27',
					refundDue: true,
				}),
				{ product, trigger: 'Backdate-Product' },
			);
			expect(
				sendEmail.mock.calls[0]?.[0].To.ContactAttributes.SubscriberAttributes,
			).toMatchObject({
				product_type: emailProductType,
			});
			expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
		},
	);

	it.each([
		{
			serviceStart: '2024-06-10',
			outcome: { type: 'immediate', willRefund: true },
			effectiveDate: '2024-06-10',
		},
		{
			serviceStart: '2024-05-26',
			outcome: { type: 'scheduled', accessEndDate: '2024-07-01' },
			effectiveDate: '2024-07-01',
		},
	])(
		'uses the print acceptance date $serviceStart with DMCCA opt-in off',
		async ({ serviceStart, outcome, effectiveDate }) => {
			subscription = printSubscriptionFixture(
				'HomeDelivery',
				productCatalog.HomeDelivery.ratePlans.Saturday,
				{ serviceStart },
			);
			paymentGateway = 'PayPal Express';
			const prediction = await preview(undefined, false);
			expect(prediction.status).toBe(200);
			expect(await prediction.json()).toEqual(outcome);
			const result = await cancel({
				reason: 'mma_other',
				applyDmccaRules: false,
			});
			expect(result.status).toBe(200);
			expect(await result.json()).toEqual(outcome);
			expectCancellationDate(effectiveDate);
			if (outcome.willRefund) {
				expect(startRefundWorkflow).toHaveBeenCalledWith(
					expect.objectContaining({
						cancellationEffectiveDate: effectiveDate,
						refundDue: true,
					}),
					{ product: 'HomeDelivery', trigger: 'Backdate-Product' },
				);
			} else {
				expect(startRefundWorkflow).not.toHaveBeenCalled();
			}
		},
	);

	it('rejects opt-in to additional print DMCCA rules before any cancellation write', async () => {
		subscription = printSubscriptionFixture(
			'HomeDelivery',
			productCatalog.HomeDelivery.ratePlans.Saturday,
			{ serviceStart: '2024-06-10' },
		);
		const expected = {
			message: 'DMCCA rules are not supported for HomeDelivery',
		};
		const prediction = await preview(undefined, true);
		expect(prediction.status).toBe(400);
		expect(await prediction.json()).toEqual(expected);
		const result = await cancel({ reason: 'mma_other', applyDmccaRules: true });
		expect(result.status).toBe(400);
		expect(await result.json()).toEqual(expected);
		expect(calls.every(({ method }) => method === 'GET')).toBe(true);
		expect(startRefundWorkflow).not.toHaveBeenCalled();
	});

	it.each([
		[
			'GuardianWeeklyDomestic',
			productCatalog.GuardianWeeklyDomestic.ratePlans.MonthlyPlus,
		],
		['HomeDelivery', productCatalog.HomeDelivery.ratePlans.Saturday],
	] as const)(
		'cancels %s before fulfilment without fetching invoices',
		async (product, plan) => {
			subscription = printSubscriptionFixture(product, plan, {
				serviceStart: '2024-06-14',
			});
			const outcome = { type: 'immediate', willRefund: false };
			const prediction = await preview();
			expect(prediction.status).toBe(200);
			expect(await prediction.json()).toEqual(outcome);
			expect(calls).toHaveLength(2);
			const result = await cancel();
			expect(result.status).toBe(200);
			expect(await result.json()).toEqual(outcome);
			expectCancellationDate('2024-06-10');
			expect(calls.some(({ path }) => path === '/v1/action/query')).toBe(false);
			expect(startRefundWorkflow).not.toHaveBeenCalled();
		},
	);

	it.each([
		{
			product: 'GuardianWeeklyRestOfWorld',
			plan: productCatalog.GuardianWeeklyRestOfWorld.ratePlans.MonthlyPlus,
			gateway: 'PayPal Express',
			amountDue: 10,
			date: '2024-06-01',
			trigger: 'Backdate-PaymentFailure',
		},
		{
			product: 'NewspaperVoucher',
			plan: productCatalog.NewspaperVoucher.ratePlans.Weekend,
			gateway: 'PayPal Express',
			amountDue: 10,
			date: '2024-06-01',
			trigger: 'Backdate-PaymentFailure',
		},
		{
			product: 'GuardianWeeklyRestOfWorld',
			plan: productCatalog.GuardianWeeklyRestOfWorld.ratePlans.MonthlyPlus,
			gateway: 'GoCardless',
			amountDue: 0,
			date: '2024-07-01',
			trigger: 'Check-DirectDebit',
		},
		{
			product: 'SubscriptionCard',
			plan: productCatalog.SubscriptionCard.ratePlans.Weekend,
			gateway: 'GoCardless',
			amountDue: 0,
			date: '2024-07-01',
			trigger: 'Check-DirectDebit',
		},
	] as const)(
		'uses $trigger without requesting a cash refund for $product',
		async ({ product, plan, gateway, amountDue, date, trigger }) => {
			subscription = printSubscriptionFixture(product, plan);
			paymentGateway = gateway;
			balance = amountDue;
			const outcome =
				amountDue > 0
					? { type: 'immediate', willRefund: false }
					: { type: 'scheduled', accessEndDate: date };
			const prediction = await preview();
			expect(prediction.status).toBe(200);
			expect(await prediction.json()).toEqual(outcome);
			expect(calls).toHaveLength(4);
			const result = await cancel();
			expect(result.status).toBe(200);
			expect(await result.json()).toEqual(outcome);
			expectCancellationDate(date);
			expect(startRefundWorkflow).toHaveBeenCalledWith(
				expect.objectContaining({
					cancellationEffectiveDate: date,
					refundDue: false,
				}),
				{ product, trigger },
			);
		},
	);

	it('rejects fixed-term Guardian Weekly gifts without writes', async () => {
		subscription = printSubscriptionFixture(
			'GuardianWeeklyDomestic',
			productCatalog.GuardianWeeklyDomestic.ratePlans.OneYearGift,
		);
		expect((await preview()).status).toBe(400);
		expect((await cancel()).status).toBe(400);
		expect(calls.every(({ method }) => method === 'GET')).toBe(true);
	});

	it.each([
		['2024-06-10T11:00:00', 200],
		['2024-06-10T13:00:00', 500],
	] as const)(
		'applies the bill-run cutoff for Guardian Weekly at %s',
		async (time, status) => {
			now.mockReturnValue(dayjs(time));
			subscription = printSubscriptionFixture(
				'GuardianWeeklyDomestic',
				productCatalog.GuardianWeeklyDomestic.ratePlans.MonthlyPlus,
				{ chargedThrough: '2024-06-10' },
			);
			paymentGateway = 'PayPal Express';
			const prediction = await preview();
			expect(prediction.status).toBe(status);
			const result = await cancel();
			expect(result.status).toBe(status);
			if (status === 200) {
				expect(await prediction.json()).toEqual({
					type: 'scheduled',
					accessEndDate: '2024-06-10',
				});
				expect(await result.json()).toEqual({
					type: 'scheduled',
					accessEndDate: '2024-06-10',
				});
				expectCancellationDate('2024-06-10');
			} else {
				expect(
					calls.every(
						({ method, path }) =>
							method === 'GET' || path === '/v1/action/query',
					),
				).toBe(true);
			}
		},
	);

	it.each([
		{
			scenario: 'zero balance on a non-DD account',
			balanceDue: 0,
			gateway: 'PayPal Express',
			date: '2024-06-01',
			trigger: undefined,
		},
		{
			scenario: 'an unpaid invoice on a non-DD account',
			balanceDue: 10,
			gateway: 'PayPal Express',
			date: '2024-06-01',
			trigger: 'Backdate-PaymentFailure',
		},
		{
			scenario: 'a 29-day-old zero-balance DD invoice',
			balanceDue: 0,
			gateway: 'GoCardless',
			date: '2024-05-12',
			trigger: 'Check-DirectDebit',
		},
		{
			scenario: 'a 30-day-old zero-balance DD invoice',
			balanceDue: 0,
			gateway: 'GoCardless',
			date: '2024-05-11',
			trigger: undefined,
		},
	] as const)(
		'cancels S+ outside cooling-off for $scenario',
		async ({ balanceDue, gateway, date, trigger }) => {
			subscription = supporterPlusPreviewSubscription({
				chargedThroughDate: balanceDue > 0 ? null : '2024-07-06',
			});
			balance = balanceDue;
			paymentGateway = gateway;
			invoiceDate = date;

			const response = await cancel();

			expect(response.status).toBe(200);
			expect(await response.json()).toEqual(
				balanceDue > 0
					? { type: 'immediate', willRefund: false }
					: { type: 'scheduled', accessEndDate: '2024-07-06' },
			);
			expectCancellationDate(balanceDue > 0 ? '2024-06-01' : '2024-07-06');
			const attributes =
				sendEmail.mock.calls[0]?.[0].To.ContactAttributes.SubscriberAttributes;
			expect(attributes).toMatchObject({ product_type: 'Supporter Plus' });
			if (balanceDue > 0) {
				expect(attributes).not.toHaveProperty('cancellation_effective_date');
			} else {
				expect(attributes).toHaveProperty(
					'cancellation_effective_date',
					'6 July 2024',
				);
			}
			expect(currentSegmentReads).toBe(1);
			const queries = calls.filter(({ path }) => path === '/v1/action/query');
			expect(queries).toHaveLength(balanceDue > 0 ? 3 : 2);
			expect(
				calls.some(({ path }) => path.startsWith('/v1/object/payment')),
			).toBe(false);
			if (trigger === undefined) {
				expect(startRefundWorkflow).not.toHaveBeenCalled();
			} else {
				expect(startRefundWorkflow).toHaveBeenCalledTimes(1);
				expect(startRefundWorkflow).toHaveBeenCalledWith(
					expect.objectContaining({
						cancellationOrderNumber: 'O-123',
						refundDue: false,
					}),
					{ product: 'SupporterPlus', trigger },
				);
			}
		},
	);

	it.each([
		{
			chargeDate: null,
			topUpDate: '2024-07-06',
			error: 'Missing chargedThroughDate for current paid period',
		},
		{
			chargeDate: '2024-07-06',
			topUpDate: '2024-09-06',
			error: 'Cannot determine a single chargedThroughDate',
		},
		{
			chargeDate: '2024-06-10',
			topUpDate: '2024-06-10',
			error: 'chargedThroughDate is stale after the bill-run deadline',
		},
	])(
		'rejects S+ preview and execute when the paid-through date is invalid: $error',
		async ({ chargeDate, topUpDate, error }) => {
			subscription = supporterPlusPreviewSubscription({
				chargedThroughDate: chargeDate,
				topUpChargedThroughDate: topUpDate,
			});
			now.mockReturnValue(dayjs('2024-06-10T14:00:00'));

			for (const request of [preview, cancel]) {
				expect((await request()).status).toBe(500);
				const actualError = errorLog.mock.lastCall?.[1];
				expect(actualError instanceof Error && actualError.message).toContain(
					error,
				);
			}
			expect(
				calls.every(
					({ method, path }) => method === 'GET' || path === '/v1/action/query',
				),
			).toBe(true);
			expect(startRefundWorkflow).not.toHaveBeenCalled();
		},
	);

	it('schedules S+ without dispatch when there is no posted positive invoice', async () => {
		subscription = supporterPlusPreviewSubscription({
			chargedThroughDate: '2024-07-06',
		});
		subscriptionInvoiceItems = [];

		expect((await cancel()).status).toBe(200);
		expectCancellationDate('2024-07-06');
		expect(startRefundWorkflow).not.toHaveBeenCalled();
		expect(
			calls.filter(({ path }) => path === '/v1/action/query'),
		).toHaveLength(1);
	});

	it('backdates S+ when the latest and previous invoices are both unpaid', async () => {
		subscription = supporterPlusPreviewSubscription({
			chargedThroughDate: '2024-07-06',
		});
		balance = 10;
		unpaidInvoiceIds.push('invoice-2');
		subscriptionInvoiceItems.push(
			invoiceItem('invoice-2', '2024-05-01T00:00:00'),
		);

		invoiceItems = [{ InvoiceId: 'invoice-2', ServiceStartDate: '2024-05-01' }];
		const response = await cancel();
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({
			type: 'immediate',
			willRefund: false,
		});
		expectCancellationDate('2024-05-01');
		expect(startRefundWorkflow).toHaveBeenCalledTimes(1);
	});

	it('fails before cancelling or starting a workflow when unpaid invoices are not consecutive', async () => {
		subscription = supporterPlusPreviewSubscription({
			chargedThroughDate: '2024-07-06',
		});
		balance = 10;
		unpaidInvoiceIds.push('invoice-3');
		subscriptionInvoiceItems.push(
			invoiceItem('invoice-2', '2024-05-15T00:00:00'),
			invoiceItem('invoice-3', '2024-05-01T00:00:00'),
		);

		expect((await cancel()).status).toBe(500);
		expect(
			calls.filter(({ path }) => path === '/v1/action/query'),
		).toHaveLength(2);
		expect(calls.some(({ path }) => path === '/v1/orders')).toBe(false);
		expect(calls.some(({ method }) => method === 'PUT')).toBe(false);
		expect(startRefundWorkflow).not.toHaveBeenCalled();
	});

	it('rejects multiple current main plans before invoice reads or mutations', async () => {
		subscription.ratePlans.push(
			...subscription.ratePlans.map((plan) => ({ ...plan, id: 'other-plan' })),
		);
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

	it.each(['/v1/action/query', '/v1/orders'])(
		'does not notify or proceed after failure at %s',
		async (path) => {
			failurePath = path;
			expect((await cancel()).status).toBe(500);
			expect(calls.at(-1)?.path).toBe(path);
			expect(sendEmail).not.toHaveBeenCalled();
			expect(publishCancellationEvent).not.toHaveBeenCalled();
			expect(
				calls.some(
					({ path, method }) =>
						path === `/v1/accounts/${subscription.accountNumber}` &&
						method === 'PUT',
				),
			).toBe(false);
		},
	);

	it('leaves AutoPay unchanged and stops before the order when the reason update fails', async () => {
		failurePath = '/v1/subscriptions/A-S12345678';
		failureMethod = 'PUT';
		expect((await cancel()).status).toBe(500);
		expect(calls.at(-1)).toMatchObject({ path: failurePath, method: 'PUT' });
		expect(calls.some(({ path }) => path === '/v1/orders')).toBe(false);
		expect(
			calls.some(
				({ path, method }) =>
					path === `/v1/accounts/${subscription.accountNumber}` &&
					method === 'PUT',
			),
		).toBe(false);
		expect(sendEmail).not.toHaveBeenCalled();
		expect(publishCancellationEvent).not.toHaveBeenCalled();
	});

	it.each([
		{
			path: `/v1/subscriptions/accounts/${subscriptionJson.accountNumber}`,
			method: 'GET',
		},
		{ path: `/v1/accounts/${subscriptionJson.accountNumber}`, method: 'PUT' },
	])(
		'attempts email and event after confirmed cancellation even when AutoPay $method $path fails',
		async ({ path, method }) => {
			failurePath = path;
			failureMethod = method;
			expect((await cancel()).status).toBe(500);
			expectCancellationDate('2024-07-01');
			expect(sendEmail).toHaveBeenCalledTimes(1);
			expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
			expect(errorLog).toHaveBeenCalledWith(
				'API request failed',
				expect.any(AggregateError),
			);
		},
	);

	it.each([
		{ success: false },
		{ success: true, status: 'Pending', orderNumber: 'O-123' },
		{ success: true, status: 'Completed' },
	])('does not notify for unconfirmed order response %j', async (result) => {
		balance = 10;
		orderResponse = result;
		expect((await cancel()).status).toBe(500);
		expect(sendEmail).not.toHaveBeenCalled();
		expect(publishCancellationEvent).not.toHaveBeenCalled();
		expect(startRefundWorkflow).not.toHaveBeenCalled();
		expect(
			calls.some(({ path }) => path.startsWith('/v1/subscriptions/accounts/')),
		).toBe(false);
	});

	it.each(['email', 'event'])(
		'attempts both post-success actions and returns 500 when %s fails',
		async (failed) => {
			if (failed === 'email') {
				sendEmail.mockRejectedValue(new Error('Email failed'));
			} else {
				publishCancellationEvent.mockRejectedValue(new Error('Event failed'));
			}
			expect((await cancel()).status).toBe(500);
			expect(sendEmail).toHaveBeenCalledTimes(1);
			expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
			expect(errorLog).toHaveBeenCalledWith(
				'API request failed',
				expect.any(AggregateError),
			);
		},
	);

	it('returns 400 on repeat execute without rewriting or resending', async () => {
		expect((await cancel()).status).toBe(200);
		subscription.status = 'Cancelled';
		const previousCallCount = calls.length;
		const response = await cancel();
		expect(response.status).toBe(400);
		expect(await response.json()).toEqual({
			message: 'Subscription is already cancelled',
		});
		expect(calls.slice(previousCallCount).map(({ method }) => method)).toEqual([
			'GET',
			'GET',
		]);
		expect(sendEmail).toHaveBeenCalledTimes(1);
		expect(publishCancellationEvent).toHaveBeenCalledTimes(1);
		expect(errorLog).not.toHaveBeenCalled();
	});
});
