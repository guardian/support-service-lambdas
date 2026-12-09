import dayjs from 'dayjs';
import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import { disableInvoiceAutoPay } from '@modules/zuora/invoice';
import { getOrder } from '@modules/zuora/orders/getOrder';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getRecentInvoiceSummary } from '../../cancel/cancellationDates';
import { isInSettlementWindow } from '../consecutiveFailures';
import {
	getPaymentSettlementStatus,
	type PaymentSettlementStatus,
} from '../paymentSettlement';
import { PermanentError } from '../permanentError';
import {
	type RefundBasis,
	refundBasisSchema,
	serviceStart,
	type SettlementSnapshot,
} from '../reconciliationPlan';
import { refundWorkflowInputSchema } from '../refundWorkflowInput';
import { getLatestInvoicePayment } from '../zuora/invoicePayment';
import { assertInvoicesOnlyForSubscription } from '../zuora/singleSubscriptionInvoices';
import { calculateRefundBasis } from './calculateRefund';
import { parseStepInput } from './stepInput';

const checkPaymentSettlementInputSchema = refundWorkflowInputSchema.extend({
	negativeInvoiceId: z.string().min(1).optional(),
	refundBasis: refundBasisSchema.optional(),
	cancellationEffectiveDate:
		refundWorkflowInputSchema.shape.cancellationEffectiveDate.optional(),
	status: z.enum(['Pending', 'Settled', 'Failed']).optional(),
});

type CheckPaymentSettlementInput = z.infer<
	typeof checkPaymentSettlementInputSchema
>;

export type CheckPaymentSettlementOutput = {
	status: PaymentSettlementStatus;
	cancellationEffectiveDate: string;
	settlement: SettlementSnapshot | null;
	refundBasis?: RefundBasis;
	paymentId?: null;
};

export const handler = async (
	event: unknown,
): Promise<CheckPaymentSettlementOutput> => {
	logger.resetContext();
	const input = parseStepInput(checkPaymentSettlementInputSchema, event);
	logger.mutableAddContext(input.subscriptionNumber);
	return checkPaymentSettlement(
		await ZuoraClient.create(stageFromEnvironment()),
		input,
	);
};

// existing executions may be in "wait 24h" state
// so migrate the old state to the new state when they wake up
// this function can be deleted once the new lambdas have been
// deployed for more than 24h.
async function migrateLegacySettlementState(
	client: ZuoraClient,
	input: CheckPaymentSettlementInput,
	summary: Awaited<ReturnType<typeof getRecentInvoiceSummary>>,
): Promise<
	Pick<
		CheckPaymentSettlementOutput,
		'cancellationEffectiveDate' | 'refundBasis' | 'paymentId'
	>
> {
	if (input.cancellationEffectiveDate !== undefined) {
		if (input.refundDue && input.refundBasis === undefined) {
			throw new PermanentError('Missing refund calculation at settlement');
		}
		return {
			cancellationEffectiveDate: input.cancellationEffectiveDate,
			refundBasis: input.refundBasis,
		};
	}
	if (input.status !== 'Pending') {
		throw new PermanentError(
			'Missing cancellation effective date outside settlement migration',
		);
	}
	const { order } = await getOrder(client, input.cancellationOrderNumber);
	const dates = order.subscriptions
		.filter(
			({ subscriptionNumber }) =>
				subscriptionNumber === input.subscriptionNumber,
		)
		.flatMap(({ orderActions }) => orderActions)
		.filter(({ type }) => type === 'CancelSubscription')
		.flatMap(({ cancelSubscription }) =>
			cancelSubscription === undefined
				? []
				: [cancelSubscription.cancellationEffectiveDate],
		);
	const [date] = dates;
	if (dates.length !== 1 || !date?.isValid()) {
		throw new PermanentError(
			`No unique cancellation date on order ${input.cancellationOrderNumber}`,
		);
	}
	const cancellationEffectiveDate = date.format('YYYY-MM-DD');
	return {
		cancellationEffectiveDate,
		// TODO:delete comment - Clear the stale ID while keeping the old graph's $exists(paymentId) choice working.
		paymentId: null,
		refundBasis: input.refundDue
			? calculateRefundBasis({ cancellationEffectiveDate }, summary)
			: undefined,
	};
}

export async function checkPaymentSettlement(
	client: ZuoraClient,
	input: CheckPaymentSettlementInput,
): Promise<CheckPaymentSettlementOutput> {
	const {
		subscriptionNumber,
		cancellationBillingDate,
		refundDue,
		negativeInvoiceId,
	} = input;
	if (refundDue && negativeInvoiceId === undefined) {
		throw new PermanentError('Missing cancellation credit at settlement');
	}
	const requestedOn = dayjs(cancellationBillingDate);
	const summary = await getRecentInvoiceSummary(
		client,
		subscriptionNumber,
		requestedOn,
	);
	const { postedInvoices, subscriptionInvoiceItems: items } = summary;
	const migrated = await migrateLegacySettlementState(client, input, summary);
	const refundInvoiceIds = new Set(migrated.refundBasis?.invoiceIds);
	const inScope = postedInvoices.filter(
		(invoice, index) =>
			isInSettlementWindow(invoice.invoiceDate, requestedOn) ||
			invoice.invoiceDate.isAfter(requestedOn, 'day') ||
			refundInvoiceIds.has(invoice.id) ||
			(index === 0 && invoice.balance > 0),
	);
	await assertInvoicesOnlyForSubscription(
		client,
		[
			...inScope.map(({ id }) => id),
			...(negativeInvoiceId === undefined ? [] : [negativeInvoiceId]),
		],
		items,
	);
	// Turn off AutoPay before fetching the payment, so after a Direct Debit fails to settle a payment run can't take a
	// new one. Otherwise we could keep waiting on new payments indefinitely, or backdate the cancellation and zero the
	// invoice while a new payment is in progress. Card payments are already settled by now, so it makes no difference.
	for (const { id } of inScope) {
		await disableInvoiceAutoPay(client, id);
	}
	const observed = [];
	for (const { id, amount, balance } of inScope) {
		const payment = await getLatestInvoicePayment(client, id);
		const status = getPaymentSettlementStatus({
			invoiceAmount: amount,
			invoiceBalance: balance,
			latestPayment: payment,
		});
		logger.log(`Payment settlement for invoice ${id} is ${status}`);
		observed.push(
			status === 'Pending'
				? { status }
				: { id, amount, balance, payment, status },
		);
	}
	const settled = observed.filter((invoice) => invoice.status !== 'Pending');
	if (settled.length !== observed.length) {
		return { status: 'Pending', settlement: null, ...migrated };
	}
	const settlement: SettlementSnapshot = settled.map(
		({ id, amount, balance, status, payment }) => ({
			id,
			amount,
			balance,
			status,
			serviceStart: serviceStart(items, id),
			payment:
				payment === undefined
					? undefined
					: { id: payment.id, amount: payment.amount },
		}),
	);
	return {
		status:
			!refundDue && settlement.some(({ status }) => status === 'Failed')
				? 'Failed'
				: 'Settled',
		settlement,
		...migrated,
	};
}
