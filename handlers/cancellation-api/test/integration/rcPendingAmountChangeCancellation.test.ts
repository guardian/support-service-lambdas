/**
 * @group integration
 */
import dayjs from 'dayjs';
import { createTestContext } from './helpers/testContext';

it('cancels an RC with a pending amount change at the current paid-through date without new invoices', async () => {
	const context = await createTestContext();
	const rc = await context.createRc();
	expect(rc.invoice.balance).toBe(0);
	expect(rc.paidThroughDate.isAfter(dayjs(), 'day')).toBe(true);

	await rc.scheduleAmountChange({
		amount: 8,
		effectiveDate: rc.paidThroughDate,
	});
	const pending = await rc.getSubscription();
	expect(
		pending.ratePlans
			.flatMap(({ ratePlanCharges }) => ratePlanCharges)
			.some(
				({ price, effectiveStartDate }) =>
					price === 8 &&
					dayjs(effectiveStartDate).isSame(rc.paidThroughDate, 'day'),
			),
	).toBe(true);
	const invoiceIdsBefore = await rc.getInvoiceIds();

	const response = await rc.cancel();
	expect(response.status).toBe(200);
	expect(response.body).toEqual({
		type: 'immediate',
		willRefund: false,
		reason: expect.stringMatching(/\S/) as unknown,
	});
	const cancelled = await rc.getSubscription();
	expect(cancelled.status).toBe('Cancelled');
	expect(cancelled.subscriptionEndDate).toEqual(rc.paidThroughDate.toDate());

	expect(
		await rc.billThrough(rc.paidThroughDate.add(2, 'month')),
	).toBeUndefined();
	expect(await rc.getInvoiceIds()).toEqual(invoiceIdsBefore);
}, 300_000);
