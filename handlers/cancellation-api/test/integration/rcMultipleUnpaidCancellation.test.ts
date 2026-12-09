/**
 * @group integration
 */
import '@hono/zod-openapi';
import dayjs from 'dayjs';
import { logger } from '@modules/logger/logger';
import { deleteAccount } from '@modules/zuora/account';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { cancelSubscription } from '@modules/zuora/orders/cancelSubscription';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import {
	getPaymentBasedCancellationTiming,
	getRecentInvoiceSummary,
} from '../../src/cancel/cancellationDates';
import { backdateFailedPayments } from '../../src/refund/handlers/backdateCancellation';
import { balanceInvoices } from '../../src/refund/handlers/balanceInvoices';
import { calculateReconciliation } from '../../src/refund/handlers/calculateRefund';
import { checkPaymentSettlement } from '../../src/refund/handlers/checkPaymentSettlement';
import { refundWorkflowInputSchema } from '../../src/refund/refundWorkflowInput';
import { createTestContext } from './helpers/testContext';

it('locally backdates and reconciles two consecutive unpaid invoices in Zuora CODE', async () => {
	const client = await ZuoraClient.create('CODE');
	const context = await createTestContext();
	expect(context.target).toBe('local');
	const today = dayjs().startOf('day');
	const startDate = today.subtract(35, 'day');
	const fixture = await context.createRc({
		startDate,
		runBilling: false,
		collectPayment: false,
	});
	try {
		const monthOne = await fixture.billThrough(startDate);
		if (!monthOne) {
			throw new Error('First invoice was not generated');
		}
		await fixture.postInvoice(monthOne);
		const monthTwo = await fixture.billThrough(today);
		if (!monthTwo) {
			throw new Error('Second invoice was not generated');
		}
		await fixture.postInvoice(monthTwo);
		expect((await fixture.getInvoice(monthOne)).balance).toBeGreaterThan(0);
		expect((await fixture.getInvoice(monthTwo)).balance).toBeGreaterThan(0);
		const timing = await getPaymentBasedCancellationTiming(client, {
			subscriptionNumber: subscriptionNumberSchema.parse(
				fixture.subscriptionNumber,
			),
			charges: fixture.subscription.ratePlans.flatMap(
				({ ratePlanCharges }) => ratePlanCharges,
			),
			gateway: 'GoCardless',
			now: today,
		});
		expect(timing.effectiveDate.format('YYYY-MM-DD')).toBe(
			startDate.format('YYYY-MM-DD'),
		);
		logger.log('API selector chose the oldest unpaid service start');
		const order = await cancelSubscription(client, {
			accountNumber: fixture.accountNumber,
			subscriptionNumber: fixture.subscriptionNumber,
			orderDate: today,
			cancellationEffectiveDate: today,
			termEndDate: dayjs(fixture.subscription.termEndDate),
		});
		const input = refundWorkflowInputSchema.parse({
			subscriptionNumber: fixture.subscriptionNumber,
			accountNumber: fixture.accountNumber,
			cancellationOrderNumber: order,
			cancellationBillingDate: today.format('YYYY-MM-DD'),
			cancellationEffectiveDate: today.format('YYYY-MM-DD'),
			refundDue: false,
		});
		const state = await checkPaymentSettlement(client, input);
		expect(state.status).toBe('Failed');
		if (!state.settlement) {
			throw new Error('Missing failed settlement');
		}
		const backdate = { ...input, settlement: state.settlement };
		const result = await backdateFailedPayments(client, backdate, today);
		expect(result.backdated).toBe(true);
		expect(result.cancellationEffectiveDate).toBe(
			startDate.format('YYYY-MM-DD'),
		);
		expect(await backdateFailedPayments(client, backdate, today)).toEqual(
			result,
		);
		logger.log(
			'Replaced cancellation order and reused its posted credit on retry',
		);
		const calculation = calculateReconciliation(
			{ ...backdate, ...result },
			await getRecentInvoiceSummary(client, input.subscriptionNumber, today),
		);
		const { reconciliationPlan } = calculation;
		expect(reconciliationPlan?.invoiceIds).toEqual([monthTwo, monthOne]);
		if (reconciliationPlan === undefined) {
			throw new Error('Missing reconciliation plan');
		}
		await balanceInvoices(
			client,
			{
				...input,
				negativeInvoiceId: result.negativeInvoiceId,
				reconciliationPlan,
			},
			today,
		);
		expect((await fixture.getInvoice(monthOne)).balance).toBe(0);
		expect((await fixture.getInvoice(monthTwo)).balance).toBe(0);
		expect((await fixture.getInvoice(result.negativeInvoiceId)).balance).toBe(
			0,
		);
		expect(await fixture.getPaymentIds()).toEqual([]);
		logger.log('Both unpaid invoices and the credit balanced without payment');
	} finally {
		await deleteAccount(client, fixture.accountNumber);
	}
}, 180_000);
