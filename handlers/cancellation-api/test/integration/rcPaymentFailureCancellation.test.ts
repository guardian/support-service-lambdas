/**
 * @group integration
 */
import { setTimeout as delay } from 'node:timers/promises';
import dayjs from 'dayjs';
import { createTestContext } from './helpers/testContext';

it('backdates an RC in early payment failure and hands billing off to the workflow', async () => {
	const today = dayjs().startOf('day');
	const startDate = today.subtract(1, 'day');
	const context = await createTestContext();
	const rc = await context.createRc({ startDate, collectPayment: false });
	expect(rc.invoice.status).toBe('Posted');
	expect(rc.invoice.balance).toBeGreaterThan(0);
	expect(rc.invoice.dueDate.isAfter(today.subtract(14, 'day'))).toBe(true);
	const invoiceIdsBefore = await rc.getInvoiceIds();

	const response = await rc.cancel();
	expect(response.status).toBe(200);
	expect(response.body).toEqual({
		type: 'immediate',
		willRefund: false,
		reason:
			"A recent payment is still unpaid. Your cancellation takes effect today, and we won't retry that payment. No refund is planned.",
	});
	const cancelled = await rc.getSubscription();
	expect(cancelled.status).toBe('Cancelled');
	expect(dayjs(cancelled.subscriptionEndDate).format('YYYY-MM-DD')).toBe(
		startDate.format('YYYY-MM-DD'),
	);

	if (context.target === 'local') {
		expect(context.startRefundWorkflow).toHaveBeenCalledWith(
			expect.objectContaining({
				subscriptionNumber: rc.subscriptionNumber,
				cancellationBillingDate: today.format('YYYY-MM-DD'),
				refundDue: false,
			}),
			{ product: 'Contribution', trigger: 'Backdate-PaymentFailure' },
		);
		expect((await rc.getInvoice()).balance).toBe(rc.invoice.balance);
		expect(await rc.getInvoiceIds()).toEqual(invoiceIdsBefore);
		return;
	}

	const deadline = Date.now() + 120_000;
	while (Date.now() < deadline) {
		const newInvoiceIds = (await rc.getInvoiceIds()).filter(
			(id) => !invoiceIdsBefore.includes(id),
		);
		const [creditId] = newInvoiceIds;
		if (creditId !== undefined) {
			expect(newInvoiceIds).toHaveLength(1);
			const [unpaid, credit] = await Promise.all([
				rc.getInvoice(),
				rc.getInvoice(creditId),
			]);
			if (
				credit.status === 'Posted' &&
				unpaid.balance === 0 &&
				credit.balance === 0
			) {
				expect(credit.amount).toBe(-rc.invoice.balance);
				expect(await rc.getPaymentIds()).toEqual([]);
				return;
			}
		}
		await delay(5_000);
	}
	throw new Error(
		'Timed out waiting for a posted credit and zero invoice balances in deployed CODE',
	);
}, 300_000);
