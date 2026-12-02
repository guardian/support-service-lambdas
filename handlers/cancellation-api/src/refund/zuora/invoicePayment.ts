import { z } from 'zod';
import { maxBy } from '@modules/arrayFunctions';
import { doQueryWithPageLimit, zoql } from '@modules/zuora/query';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import type { SettlementPayment } from '../paymentSettlement';

export type InvoicePayment = SettlementPayment & {
	id: string;
	// the amount applied to this invoice, as a payment can be split across invoices
	amount: number;
};

const invoicePaymentRecordSchema = z.object({
	PaymentId: z.string(),
	Amount: z.number(),
	CreatedDate: z.string(),
});

const paymentSchema = z.object({
	Id: z.string(),
	Status: z.string(),
	GatewayState: z.string(),
	PaymentMethodId: z.string(),
});

const paymentMethodSchema = z.object({ Type: z.string() });

/**
 * Gets the most recent payment applied to an invoice, so a successful retry of a failed payment is the one that
 * counts. Returns undefined if the invoice has no payments.
 */
export async function getLatestInvoicePayment(
	zuoraClient: ZuoraClient,
	invoiceId: string,
): Promise<InvoicePayment | undefined> {
	const records = await doQueryWithPageLimit(
		zuoraClient,
		zoql`select PaymentId, Amount, CreatedDate from InvoicePayment where InvoiceId = ${invoiceId}`,
		invoicePaymentRecordSchema,
		1,
	);
	const latest = maxBy(records, ({ CreatedDate }) => Date.parse(CreatedDate));
	if (latest === undefined) {
		return undefined;
	}
	const payment = await zuoraClient.get(
		`/v1/object/payment/${latest.PaymentId}`,
		paymentSchema,
	);
	const paymentMethod = await zuoraClient.get(
		`/v1/object/payment-method/${payment.PaymentMethodId}`,
		paymentMethodSchema,
	);
	return {
		id: payment.Id,
		amount: latest.Amount,
		status: payment.Status,
		gatewayState: payment.GatewayState,
		paymentMethodType: paymentMethod.Type,
	};
}

const paymentInvoicesQueryResponseSchema = z.object({
	done: z.boolean(),
	records: z.array(z.object({ InvoiceId: z.string() })).default([]),
});

/**
 * Gets the invoices a payment was applied to.
 */
export async function getPaymentInvoiceIds(
	zuoraClient: ZuoraClient,
	paymentId: string,
): Promise<string[]> {
	const { done, records } = await doQuery(
		zuoraClient,
		`select InvoiceId from InvoicePayment where PaymentId = '${paymentId}'`,
		paymentInvoicesQueryResponseSchema,
	);
	if (!done) {
		throw new PermanentError(`Too many invoices for payment ${paymentId}`);
	}
	return [...new Set(records.map(({ InvoiceId }) => InvoiceId))];
}

/**
 * Gets how much of a payment has already been refunded.
 */
export async function getPaymentRefundAmount(
	zuoraClient: ZuoraClient,
	paymentId: string,
): Promise<number> {
	const { RefundAmount } = await zuoraClient.get(
		`/v1/object/payment/${paymentId}`,
		z.object({ RefundAmount: z.number() }),
	);
	return RefundAmount;
}
