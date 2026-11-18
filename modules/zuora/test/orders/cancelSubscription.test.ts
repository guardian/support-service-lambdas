import dayjs from 'dayjs';
import { logger } from '@modules/logger/logger';
import { getInvoice } from '@modules/zuora/invoice';
import { createOrderAsynchronously } from '@modules/zuora/orders/asyncOrderRequests';
import {
	buildCancellationOrder,
	buildCancellationOrderRequest,
	cancelSubscription,
	cancelSubscriptionWithOrder,
	zeroOrOneInvoiceNumber,
} from '@modules/zuora/orders/cancelSubscription';
import { ZuoraClient } from '@modules/zuora/zuoraClient';

jest.mock('@modules/zuora/invoice');
jest.mock('@modules/zuora/orders/asyncOrderRequests');

const input = {
	accountNumber: 'A01234567',
	subscriptionNumber: 'A-S01234567',
	orderDate: dayjs('2026-08-21'),
	cancellationEffectiveDate: dayjs('2026-08-21'),
};

describe('cancelSubscription', () => {
	const input = {
		accountNumber: 'A123',
		subscriptionNumber: 'A-S123',
		orderDate: dayjs('2026-11-23'),
		cancellationEffectiveDate: dayjs('2026-12-01'),
		termEndDate: dayjs('2026-12-01'),
	};

	afterEach(() => jest.restoreAllMocks());

	it.each(['2026-11-01', '2026-12-01'])(
		'does not renew when cancellation %s is within/on term end',
		(date) => {
			const order = buildCancellationOrder({
				...input,
				cancellationEffectiveDate: dayjs(date),
			});
			expect(order.subscriptions[0]?.orderActions).toEqual([
				{
					type: 'CancelSubscription',
					triggerDates: [{ name: 'ContractEffective', triggerDate: date }],
					cancelSubscription: {
						cancellationPolicy: 'SpecificDate',
						cancellationEffectiveDate: date,
					},
				},
			]);
			expect(order.processingOptions).toEqual({
				runBilling: false,
				collectPayment: false,
			});
			expect(order.orderDate).toBe('2026-11-23');
		},
	);

	it('prepends renewal in the same order only when cancellation is beyond term end', () => {
		const order = buildCancellationOrder({
			...input,
			termEndDate: dayjs('2026-11-30'),
		});
		expect(order.subscriptions[0]?.orderActions).toEqual([
			{
				type: 'RenewSubscription',
				triggerDates: [
					{ name: 'ContractEffective', triggerDate: '2026-11-23' },
					{ name: 'CustomerAcceptance', triggerDate: '2026-11-23' },
				],
			},
			expect.objectContaining({ type: 'CancelSubscription' }),
		]);
	});

	it('returns the order number without idempotency headers or a custom timeout', async () => {
		jest.spyOn(logger, 'log').mockImplementation(() => undefined);
		const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(
			Response.json({
				success: true,
				status: 'Completed',
				orderNumber: 'O-123',
			}),
		);
		const client = new ZuoraClient({
			getAuthorisation: () =>
				Promise.resolve({
					baseUrl: 'https://example.invalid',
					authHeaders: {},
				}),
		});
		await expect(cancelSubscription(client, input)).resolves.toBe('O-123');
		expect(fetch).toHaveBeenCalledWith(
			'https://example.invalid/v1/orders',
			expect.objectContaining({
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				signal: undefined,
			}),
		);
	});
});

describe('buildCancellationOrderRequest', () => {
	it('builds a billing cancellation order', () => {
		expect(buildCancellationOrderRequest(input)).toEqual({
			orderDate: '2026-08-21',
			existingAccountNumber: 'A01234567',
			subscriptions: [
				{
					subscriptionNumber: 'A-S01234567',
					orderActions: [
						{
							type: 'CancelSubscription',
							triggerDates: [
								{
									name: 'ContractEffective',
									triggerDate: '2026-08-21',
								},
							],
							cancelSubscription: {
								cancellationPolicy: 'SpecificDate',
								cancellationEffectiveDate: '2026-08-21',
							},
						},
					],
				},
			],
			processingOptions: {
				runBilling: true,
				collectPayment: false,
			},
		});
	});

	it('sets the cancellation reasons on the subscription', () => {
		const cancellationReasons = {
			UserCancellationReason__c: 'mma_other',
			CancellationReason__c: 'Customer',
		};
		expect(
			buildCancellationOrderRequest({ ...input, cancellationReasons })
				.subscriptions[0]?.customFields,
		).toEqual(cancellationReasons);
	});
});

describe('zeroOrOneInvoiceNumber', () => {
	it('returns the only invoice number', () => {
		expect(zeroOrOneInvoiceNumber(['INV-000001'])).toBe('INV-000001');
	});

	it.each([undefined, []])(
		'returns undefined when the cancellation does not generate an invoice',
		(invoiceNumbers) => {
			expect(zeroOrOneInvoiceNumber(invoiceNumbers)).toBeUndefined();
		},
	);

	it('rejects a cancellation order that generated multiple invoices', () => {
		expect(() => zeroOrOneInvoiceNumber(['INV-000001', 'INV-000002'])).toThrow(
			'more than one invoice for a single subscription cancellation',
		);
	});
});

describe('cancelSubscriptionWithOrder', () => {
	const zuoraClient = {} as ZuoraClient;

	beforeEach(() => {
		jest.clearAllMocks();
	});

	it('looks up the invoice id returned by the completed order', async () => {
		jest.mocked(createOrderAsynchronously).mockResolvedValue({
			status: 'Completed',
			invoiceNumbers: ['INV-000001'],
		});
		jest.mocked(getInvoice).mockResolvedValue({
			id: '8a123',
			amount: -10,
			amountWithoutTax: -10,
			balance: -10,
			accountId: '8a456',
		});

		await expect(
			cancelSubscriptionWithOrder(
				zuoraClient,
				input,
				180_000,
				'stripe-dispute-cancellation-dp_123',
			),
		).resolves.toBe('8a123');

		expect(createOrderAsynchronously).toHaveBeenCalledWith(
			zuoraClient,
			buildCancellationOrderRequest(input),
			180_000,
			{ idempotencyKey: 'stripe-dispute-cancellation-dp_123' },
		);
		expect(getInvoice).toHaveBeenCalledWith(zuoraClient, 'INV-000001');
	});

	it('does not look up an invoice when the cancellation order does not generate one', async () => {
		jest.mocked(createOrderAsynchronously).mockResolvedValue({
			status: 'Completed',
		});

		await expect(
			cancelSubscriptionWithOrder(
				zuoraClient,
				input,
				180_000,
				'stripe-dispute-cancellation-dp_123',
			),
		).resolves.toBeUndefined();

		expect(getInvoice).not.toHaveBeenCalled();
	});
});
