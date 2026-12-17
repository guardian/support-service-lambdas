/**
 * @group integration
 */
import dayjs from 'dayjs';
import { createTestContext } from './helpers/testContext';

it('cancels an RC before its first charge takes effect', async () => {
	const today = dayjs().startOf('day');
	const startDate = today.add(1, 'week');
	const context = await createTestContext();
	const rc = await context.createRc({
		startDate,
		runBilling: false,
		collectPayment: false,
	});
	expect(
		rc.subscription.ratePlans.some(({ ratePlanCharges }) =>
			ratePlanCharges.some(({ effectiveStartDate }) =>
				dayjs(effectiveStartDate).isSame(startDate, 'day'),
			),
		),
	).toBe(true);
	expect(await rc.getInvoiceIds()).toEqual([]);

	const response = await rc.cancel();

	expect(response.status).toBe(200);
	expect(response.body).toEqual({
		type: 'immediate',
		willRefund: false,
		reason:
			'There is no current plan to refund, so your cancellation takes effect today.',
	});
	const cancelled = await rc.getSubscription();
	expect(cancelled.status).toBe('Cancelled');
	expect(dayjs(cancelled.subscriptionEndDate).isSame(today, 'day')).toBe(true);
	expect(await rc.billThrough(startDate.add(1, 'month'))).toBeUndefined();
	expect(await rc.getInvoiceIds()).toEqual([]);
}, 300_000);
