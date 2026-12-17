/**
 * @group integration
 */
import dayjs from 'dayjs';
import { getIfDefined } from '@modules/nullAndUndefined';
import { createTestContext } from './helpers/testContext';

it('cancels an RC during its active two-month pause without creating further invoices', async () => {
	const today = dayjs().startOf('day');
	const startDate = today.subtract(1, 'week');
	const context = await createTestContext();
	const rc = await context.createRc({
		startDate,
		runBilling: false,
		collectPayment: false,
	});
	await rc.pause(startDate);
	const invoiceId = getIfDefined(
		await rc.billThrough(today),
		'Expected a zero-value invoice for the paused period',
	);
	await rc.postInvoice(invoiceId);
	const invoice = await rc.getInvoice(invoiceId);
	expect(invoice.amount).toBe(0);
	expect(invoice.balance).toBe(0);

	const pauseCharge = await rc.getPauseCharge();
	expect(pauseCharge.discountPercentage).toBe(100);
	expect(pauseCharge.upToPeriods).toBe(2);
	expect(pauseCharge.upToPeriodsType).toBe('Months');
	expect(dayjs(pauseCharge.effectiveStartDate).isAfter(today)).toBe(false);
	expect(dayjs(pauseCharge.effectiveEndDate).isAfter(today)).toBe(true);
	const paidThroughDate = await rc.getPaidThroughDate();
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
	expect(cancelled.subscriptionEndDate).toEqual(paidThroughDate.toDate());
	expect(paidThroughDate.isAfter(today)).toBe(true);
	expect(paidThroughDate.isAfter(dayjs(pauseCharge.effectiveEndDate))).toBe(
		false,
	);

	expect(
		await rc.billThrough(dayjs(pauseCharge.effectiveEndDate).add(1, 'month')),
	).toBeUndefined();
	expect(await rc.getInvoiceIds()).toEqual(invoiceIdsBefore);
}, 300_000);
