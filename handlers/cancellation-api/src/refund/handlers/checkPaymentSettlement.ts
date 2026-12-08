import dayjs from 'dayjs';
import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { disableInvoiceAutoPay } from '@modules/zuora/invoice';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getRecentInvoiceSummary } from '../../cancel/cancellationDates';
import type { PaymentSettlementStatus } from '../paymentSettlement';
import { getPaymentSettlementStatus } from '../paymentSettlement';
import { PermanentError } from '../permanentError';
import { getLatestInvoicePayment } from '../zuora/invoicePayment';
import { assertInvoicesOnlyForSubscription } from '../zuora/singleSubscriptionInvoices';
import { parseStepInput } from './stepInput';

const checkPaymentSettlementInputSchema = z.object({
	subscriptionNumber: subscriptionNumberSchema,
	// set when a refund is due, otherwise the latest posted positive invoice is checked
	paidInvoiceId: z.string().min(1).optional(),
	// the cancellation invoice, set when a refund is due
	negativeInvoiceId: z.string().min(1).optional(),
});

type CheckPaymentSettlementInput = z.infer<
	typeof checkPaymentSettlementInputSchema
>;

export type CheckPaymentSettlementOutput = {
	invoiceId: string;
	status: PaymentSettlementStatus;
	paymentId?: string;
	paymentAmount?: number;
};

export const handler = async (
	event: unknown,
): Promise<CheckPaymentSettlementOutput> => {
	logger.resetContext();
	const input = parseStepInput(checkPaymentSettlementInputSchema, event);
	logger.mutableAddContext(input.subscriptionNumber);
	const zuoraClient = await ZuoraClient.create(stageFromEnvironment());
	return checkPaymentSettlement(zuoraClient, input, dayjs());
};

export async function checkPaymentSettlement(
	zuoraClient: ZuoraClient,
	{
		subscriptionNumber,
		paidInvoiceId,
		negativeInvoiceId,
	}: CheckPaymentSettlementInput,
	today: dayjs.Dayjs,
): Promise<CheckPaymentSettlementOutput> {
	const { latestInvoice, previousInvoice, subscriptionInvoiceItems } =
		await getRecentInvoiceSummary(zuoraClient, subscriptionNumber, today);
	if (latestInvoice === undefined) {
		throw new PermanentError(
			`Subscription ${subscriptionNumber} has no posted positive invoice`,
		);
	}
	const { id: invoiceId, amount, balance } = latestInvoice;
	if (paidInvoiceId !== undefined && paidInvoiceId !== invoiceId) {
		throw new PermanentError(
			`Invoice ${paidInvoiceId} selected for refund is not the latest posted positive invoice (${invoiceId})`,
		);
	}
	if (previousInvoice !== undefined) {
		const { id, amount, balance } = previousInvoice;
		const latestPayment =
			balance === 0 && amount > 0
				? await getLatestInvoicePayment(zuoraClient, id)
				: undefined;
		if (
			latestPayment === undefined ||
			getPaymentSettlementStatus({
				invoiceAmount: amount,
				invoiceBalance: balance,
				latestPayment,
			}) !== 'Settled'
		) {
			throw new PermanentError(
				`Previous invoice ${id} for subscription ${subscriptionNumber} is not fully paid and confirmed settled; manual recovery required`,
			);
		}
	}
	// Check that all invoice items in this invoice are for the cancelled subscription,
	// otherwise throw and leave for manual handling
	await assertInvoicesOnlyForSubscription(
		zuoraClient,
		negativeInvoiceId === undefined
			? [invoiceId]
			: [invoiceId, negativeInvoiceId],
		subscriptionInvoiceItems,
	);
	// Turn off AutoPay before fetching the payment, so after a Direct Debit fails to settle a payment run can't take a
	// new one. Otherwise we could keep waiting on new payments indefinitely, or backdate the cancellation and zero the
	// invoice while a new payment is in progress. Card payments are already settled by now, so it makes no difference.
	await disableInvoiceAutoPay(zuoraClient, invoiceId);
	const latestPayment = await getLatestInvoicePayment(zuoraClient, invoiceId);
	const status = getPaymentSettlementStatus({
		invoiceAmount: amount,
		invoiceBalance: balance,
		latestPayment,
	});
	logger.log(`Payment settlement for invoice ${invoiceId} is ${status}`, {
		amount,
		balance,
		latestPayment,
	});
	return {
		invoiceId,
		status,
		paymentId: latestPayment?.id,
		paymentAmount: latestPayment?.amount,
	};
}
