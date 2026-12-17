/**
 * @group integration
 */
import dayjs from 'dayjs';
import { createTestContext } from './helpers/testContext';

it('cancels a newly purchased paid monthly RC at its charged-through date but responds immediate/no-refund', async () => {
	const context = await createTestContext();
	const rc = await context.createRc();
	expect(rc.invoice.balance).toBe(0);
	const invoiceIdsBefore = await rc.getInvoiceIds();

	const response = await rc.cancel();
	expect(response.status).toBe(200);
	expect(response.body).toEqual({
		type: 'immediate',
		willRefund: false,
		reason: 'Your recurring contribution stops today. No refund is planned.',
	});
	const cancelled = await rc.getSubscription();
	expect(cancelled.status).toBe('Cancelled');
	expect(cancelled.subscriptionEndDate).toEqual(rc.paidThroughDate.toDate());
	expect(rc.paidThroughDate.isAfter(dayjs().startOf('day'))).toBe(true);

	expect(
		await rc.billThrough(rc.paidThroughDate.add(1, 'month')),
	).toBeUndefined();
	expect(await rc.getInvoiceIds()).toEqual(invoiceIdsBefore);
}, 300_000);
