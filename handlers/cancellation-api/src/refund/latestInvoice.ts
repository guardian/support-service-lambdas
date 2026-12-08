import { maxBy } from '@modules/arrayFunctions';
import { fromPence } from './money';
import { PermanentError } from './permanentError';
import { groupByInvoice, invoiceTotalPence } from './refundAmount';
import type { SubscriptionInvoiceItem } from './subscriptionInvoiceItem';

export function getOtherPositiveInvoiceIds(
	invoiceItems: SubscriptionInvoiceItem[],
	invoiceId: string,
): string[] {
	return getPositiveInvoices(invoiceItems)
		.map(({ invoiceId }) => invoiceId)
		.filter((id) => id !== invoiceId);
}

export function getLatestPositiveInvoiceId(
	invoiceItems: SubscriptionInvoiceItem[],
): string {
	const latest = maxBy(
		getPositiveInvoices(invoiceItems),
		({ chargeDate }) => chargeDate,
	);
	if (latest === undefined) {
		throw new Error('Subscription has no positive invoice');
	}
	return latest.invoiceId;
}

export function getPositiveInvoices(invoiceItems: SubscriptionInvoiceItem[]) {
	return groupByInvoice(invoiceItems).filter(
		(invoice) => invoiceTotalPence(invoice) > 0,
	);
}

/**
 * Nothing is billed after a cancellation, so the subscription's latest invoice is the cancellation's credit invoice.
 * It is £0 rather than negative if the cancelled period was free, e.g. under a 100% discount.
 */
export function getCancellationInvoiceId(
	invoiceItems: SubscriptionInvoiceItem[],
): string {
	const latest = maxBy(
		groupByInvoice(invoiceItems),
		({ chargeDate }) => chargeDate,
	);
	if (latest === undefined) {
		throw new PermanentError('Subscription has no invoices');
	}
	const total = invoiceTotalPence(latest);
	if (total > 0) {
		throw new PermanentError(
			`Latest invoice ${latest.invoiceId} is not a cancellation credit, its total is ${fromPence(total)}`,
		);
	}
	return latest.invoiceId;
}
