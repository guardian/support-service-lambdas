import type { Dayjs } from 'dayjs';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getPositiveInvoices } from '../refund/latestInvoice';
import { getSubscriptionInvoiceItems } from '../refund/zuora/subscriptionInvoiceItems';
import { getPostedInvoiceBalances } from '../refund/zuora/unpaidInvoices';

export async function getRecentInvoiceSummary(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	now: Dayjs,
) {
	const subscriptionInvoiceItems = await getSubscriptionInvoiceItems(
		zuoraClient,
		subscriptionNumber,
		now,
	);
	const invoices = getPositiveInvoices(subscriptionInvoiceItems);
	const posted = await getPostedInvoiceBalances(
		zuoraClient,
		invoices.map(({ invoiceId }) => invoiceId),
	);
	const postedById = new Map(
		posted.map(({ Id, Amount, Balance, InvoiceDate }) => [
			Id,
			{
				id: Id,
				amount: Amount,
				balance: Balance,
				invoiceDate: InvoiceDate,
			},
		]),
	);
	const postedInvoices = invoices
		.toSorted((a, b) => b.chargeDate - a.chargeDate)
		.flatMap(({ invoiceId }) => {
			const invoice = postedById.get(invoiceId);
			return invoice === undefined ? [] : [invoice];
		});
	return {
		subscriptionInvoiceItems,
		postedInvoices,
	};
}

export type RecentInvoiceSummary = Awaited<
	ReturnType<typeof getRecentInvoiceSummary>
>;
