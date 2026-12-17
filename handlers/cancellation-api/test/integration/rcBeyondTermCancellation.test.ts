/**
 * @group integration
 */
import dayjs from 'dayjs';
import { createTestContext } from './helpers/testContext';

it('renews then cancels beyond term end in one completed order without billing or collection', async () => {
	const context = await createTestContext();
	const rc = await context.createRc();
	expect(rc.invoice.balance).toBe(0);

	const shortenedTermEnd = dayjs().startOf('day').add(7, 'day');
	await rc.shortenTerm(shortenedTermEnd);
	const shortened = await rc.getSubscription();
	expect(dayjs(shortened.termEndDate).format('YYYY-MM-DD')).toBe(
		shortenedTermEnd.format('YYYY-MM-DD'),
	);
	expect(rc.paidThroughDate.isAfter(shortenedTermEnd, 'day')).toBe(true);
	expect(await rc.getPaidThroughDate()).toEqual(rc.paidThroughDate);
	const invoiceIdsBefore = await rc.getInvoiceIds();
	const paymentIdsBefore = await rc.getPaymentIds();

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
	expect(dayjs(cancelled.termEndDate).isBefore(rc.paidThroughDate, 'day')).toBe(
		false,
	);
	expect(dayjs(cancelled.termStartDate).format('YYYY-MM-DD')).toBe(
		shortenedTermEnd.format('YYYY-MM-DD'),
	);
	const order = await rc.getCancellationOrder();
	expect(order.status).toBe('Completed');
	expect(order.orderActions.map(({ type }) => type)).toEqual([
		'RenewSubscription',
		'CancelSubscription',
	]);
	expect(
		order.orderActions
			.find(({ type }) => type === 'CancelSubscription')
			?.cancelSubscription?.cancellationEffectiveDate.toDate(),
	).toEqual(rc.paidThroughDate.toDate());
	expect(await rc.getInvoiceIds()).toEqual(invoiceIdsBefore);
	expect(await rc.getPaymentIds()).toEqual(paymentIdsBefore);

	expect(
		await rc.billThrough(rc.paidThroughDate.add(1, 'month')),
	).toBeUndefined();
	expect(await rc.getInvoiceIds()).toEqual(invoiceIdsBefore);
}, 300_000);
