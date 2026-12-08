/**
 * @group integration
 */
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
	expect(response.body).toEqual({ type: 'immediate', willRefund: false });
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
	}
}, 300_000);
