import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import { disableInvoiceAutoPay } from '@modules/zuora/invoice';
import { getOrder } from '@modules/zuora/orders/getOrder';
import { dateOnlyCodec } from '@modules/zuora/utils/dateOnlyCodec';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getRecentInvoiceSummary } from '../../cancel/getRecentInvoiceSummary';
import { isInSettlementWindow } from '../consecutiveFailures';
import { hasPositiveInvoiceAmount } from '../money';
import {
	getPaymentSettlementStatus,
	paymentSettlementStatusSchema,
} from '../paymentSettlement';
import { PermanentError } from '../permanentError';
import {
	refundInvoiceIdsSchema,
	selectRefundInvoiceIds,
	serviceStart,
	type SettlementSnapshot,
	settlementSnapshotSchema,
} from '../reconciliationPlan';
import { createRefundStepHandler } from '../refundStepHandler';
import { refundWorkflowInputSchema } from '../refundWorkflowInput';
import { getLatestInvoicePayment } from '../zuora/invoicePayment';
import { assertInvoicesOnlyForSubscription } from '../zuora/singleSubscriptionInvoices';

const checkPaymentSettlementInputSchema = refundWorkflowInputSchema
	.pick({
		subscriptionNumber: true,
		cancellationBillingDate: true,
		cancellationEffectiveDate: true,
	})
	.extend({
		negativeInvoiceId: z.string().min(1).optional(),
	});

const legacySettlementInputSchema = checkPaymentSettlementInputSchema.extend({
	cancellationEffectiveDate: z.undefined().optional(),
	cancellationOrderNumber:
		refundWorkflowInputSchema.shape.cancellationOrderNumber,
	status: z.literal('Pending'),
});

const migratedSettlementInputSchema = checkPaymentSettlementInputSchema.extend({
	paymentId: z.null(),
});

const settlementInputSchema = z.union([
	migratedSettlementInputSchema,
	checkPaymentSettlementInputSchema,
	legacySettlementInputSchema,
]);

type CheckPaymentSettlementInput = z.infer<typeof settlementInputSchema>;

const checkPaymentSettlementOutputSchema = z.object({
	status: paymentSettlementStatusSchema,
	cancellationEffectiveDate: dateOnlyCodec.optional(),
	settlement: settlementSnapshotSchema.nullable(),
	refundInvoiceIds: refundInvoiceIdsSchema.optional(),
	paymentId: z.null().optional(),
});

type CheckPaymentSettlementOutput = z.output<
	typeof checkPaymentSettlementOutputSchema
>;

export const handler = createRefundStepHandler(
	settlementInputSchema,
	checkPaymentSettlementOutputSchema,
	checkPaymentSettlement,
);

// existing executions may be in "wait 24h" state
// so migrate the old state to the new state when they wake up
// this function can be deleted once the new lambdas have been
// deployed for more than 24h.
async function migrateLegacySettlementState(
	client: ZuoraClient,
	input: z.infer<typeof legacySettlementInputSchema>,
) {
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
	const [cancellationEffectiveDate] = dates;
	if (dates.length !== 1 || !cancellationEffectiveDate?.isValid()) {
		throw new PermanentError(
			`No unique cancellation date on order ${input.cancellationOrderNumber}`,
		);
	}
	return {
		cancellationEffectiveDate: cancellationEffectiveDate
			.utc(true)
			.startOf('day'),
		// Clear the stale ID while keeping the old graph's $exists(paymentId) choice working.
		paymentId: null,
	};
}

export async function checkPaymentSettlement(
	client: ZuoraClient,
	input: CheckPaymentSettlementInput,
): Promise<CheckPaymentSettlementOutput> {
	const { subscriptionNumber, cancellationBillingDate, negativeInvoiceId } =
		input;
	const dates =
		input.cancellationEffectiveDate === undefined
			? await migrateLegacySettlementState(client, input)
			: { cancellationEffectiveDate: input.cancellationEffectiveDate };
	const migrated = 'paymentId' in dates ? dates : {};
	const requestedOn = cancellationBillingDate;
	const summary = await getRecentInvoiceSummary(
		client,
		subscriptionNumber,
		requestedOn,
	);
	const { postedInvoices, subscriptionInvoiceItems: items } = summary;
	const inScope = postedInvoices
		.filter(hasPositiveInvoiceAmount)
		.filter(
			({ invoiceDate }) =>
				isInSettlementWindow(invoiceDate, requestedOn) ||
				invoiceDate.isAfter(requestedOn, 'day'),
		);
	await assertInvoicesOnlyForSubscription(
		client,
		[
			...inScope.map(({ id }) => id),
			...(negativeInvoiceId === undefined ? [] : [negativeInvoiceId]),
		],
		items,
	);
	// Validate the refund invoice set before changing AutoPay or waiting for settlement.
	const refundInvoiceIds =
		negativeInvoiceId === undefined
			? undefined
			: selectRefundInvoiceIds(dates.cancellationEffectiveDate, summary);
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
	// The null payment ID survives further waits and marks the old graph, which routes Failed before checking refundDue.  can be deleted in 14 days.
	const legacyRefund =
		negativeInvoiceId !== undefined &&
		('paymentId' in migrated || 'paymentId' in input);
	return {
		status:
			!legacyRefund && settlement.some(({ status }) => status === 'Failed')
				? 'Failed'
				: 'Settled',
		settlement,
		...(refundInvoiceIds !== undefined && { refundInvoiceIds }),
		...migrated,
	};
}
