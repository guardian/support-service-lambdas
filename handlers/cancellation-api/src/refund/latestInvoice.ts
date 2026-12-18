import { maxBy } from '@modules/arrayFunctions';
import { groupByInvoice, invoiceTotalPence } from './refundAmount';
import type { SubscriptionInvoiceItem } from './subscriptionInvoiceItem';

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
