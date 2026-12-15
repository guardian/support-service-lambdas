import type { Dayjs } from 'dayjs';
import { chunkArray } from '@modules/arrayFunctions';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { groupByInvoice, invoiceTotalPence } from '../refund/refundAmount';
import { getSubscriptionInvoiceItems } from '../refund/zuora/subscriptionInvoiceItems';
import {
	getPostedInvoiceBalances,
	maxPostedInvoiceIdsPerQuery,
} from '../refund/zuora/unpaidInvoices';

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
	const invoices = groupByInvoice(subscriptionInvoiceItems)
		.map((invoice) => ({
			invoiceId: invoice.invoiceId,
			chargeDate: invoice.chargeDate,
			subscriptionAmountPence: invoiceTotalPence(invoice),
		}))
		.filter(({ subscriptionAmountPence }) => subscriptionAmountPence >= 0);
	const posted = (
		await Promise.all(
			chunkArray(
				invoices.map(({ invoiceId }) => invoiceId),
				maxPostedInvoiceIdsPerQuery,
			).map((invoiceIds) => getPostedInvoiceBalances(zuoraClient, invoiceIds)),
		)
	).flat();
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
		.flatMap(({ invoiceId, subscriptionAmountPence }) => {
			const invoice = postedById.get(invoiceId);
			return invoice === undefined
				? []
				: [{ ...invoice, subscriptionAmountPence }];
		});
	return {
		subscriptionInvoiceItems,
		postedInvoices,
	};
}

export type RecentInvoiceSummary = Awaited<
	ReturnType<typeof getRecentInvoiceSummary>
>;
