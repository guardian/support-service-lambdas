import { getOrderResponseSchema } from '@modules/zuora/orders/getOrder';

const orderResponse = (cancellationEffectiveDate: string) => ({
	success: true,
	order: {
		orderNumber: 'O-123',
		subscriptions: [
			{
				subscriptionNumber: 'A-S123',
				orderActions: [
					{
						type: 'CancelSubscription',
						cancelSubscription: { cancellationEffectiveDate },
					},
				],
			},
		],
	},
});

it('decodes the order cancellation date to UTC midnight and encodes it without a time', () => {
	const response = orderResponse('2026-12-12');
	const order = getOrderResponseSchema.decode(response);
	const date =
		order.order.subscriptions[0]?.orderActions[0]?.cancelSubscription
			?.cancellationEffectiveDate;
	expect(date?.toISOString()).toBe('2026-12-12T00:00:00.000Z');
	expect(getOrderResponseSchema.encode(order)).toEqual(response);
});

it('rejects a timestamp in the date-only cancellation field', () => {
	expect(() =>
		getOrderResponseSchema.parse(orderResponse('2026-12-12T00:00:00Z')),
	).toThrow(/cancellationEffectiveDate/);
});
