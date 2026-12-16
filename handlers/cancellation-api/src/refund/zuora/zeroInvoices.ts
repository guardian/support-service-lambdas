import type { Dayjs } from 'dayjs';
import { logger } from '@modules/logger/logger';
import {
	creditInvoice,
	getInvoice,
	getInvoiceItems,
} from '@modules/zuora/invoice';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { creditableInvoiceItemSchema } from '../creditableInvoiceItem';
import { penceSchema } from '../money';
import type { InvoiceAdjustment } from '../zeroInvoiceAdjustments';
import { zeroInvoiceAdjustments } from '../zeroInvoiceAdjustments';

/**
 * Brings invoices' balances to zero with invoice item adjustments.
 * Every invoice is checked before any is adjusted, so if one has a balance its items don't account for
 * (e.g. a partial payment or credit balance transfer) none of them are changed.
 * Safe to re-run: an invoice with nothing left to credit is left alone, and a partly adjusted one is finished off.
 */
export async function zeroInvoices({
	zuoraClient,
	invoiceIds,
	adjustmentDate,
	comment,
}: {
	zuoraClient: ZuoraClient;
	invoiceIds: string[];
	adjustmentDate: Dayjs;
	comment: string;
}): Promise<void> {
	const invoiceAdjustments: Array<[string, InvoiceAdjustment[]]> = [];
	for (const invoiceId of invoiceIds) {
		invoiceAdjustments.push([
			invoiceId,
			await getZeroInvoiceAdjustments(zuoraClient, invoiceId),
		]);
	}
	for (const [invoiceId, adjustments] of invoiceAdjustments) {
		logger.log(`Adjusting invoice ${invoiceId} to zero`, adjustments);
		for (const { SourceId, Amount, Type, SourceType } of adjustments) {
			await creditInvoice(
				adjustmentDate,
				zuoraClient,
				invoiceId,
				SourceId,
				Amount,
				Type,
				SourceType,
				comment,
			);
		}
	}
}

async function getZeroInvoiceAdjustments(
	zuoraClient: ZuoraClient,
	invoiceId: string,
): Promise<InvoiceAdjustment[]> {
	const { amount, balance } = await getInvoice(zuoraClient, invoiceId);
	const { invoiceItems } = await getInvoiceItems(zuoraClient, invoiceId);
	logger.log(`Checking invoice ${invoiceId} with balance ${balance}`);
	// parsed outside the client, so a fraction of a penny is a PermanentError rather than a retryable error
	return zeroInvoiceAdjustments({
		invoiceItems: invoiceItems.map((item) =>
			creditableInvoiceItemSchema.parse(item),
		),
		invoiceAmount: penceSchema.parse(amount),
		balance: penceSchema.parse(balance),
	});
}
