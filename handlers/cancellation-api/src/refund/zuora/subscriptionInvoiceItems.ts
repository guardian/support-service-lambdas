import type { Dayjs } from 'dayjs';
import { z } from 'zod';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import { doQueryWithPageLimit, zoql } from '@modules/zuora/query';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import type { SubscriptionInvoiceItem } from '../subscriptionInvoiceItem';
import { subscriptionInvoiceItemSchema } from '../subscriptionInvoiceItem';

// The toPence function in subscriptionInvoiceItemSchema throws a PermanentError on a fraction of a penny.
// However if this occurs within the zuoraClient it will be wrapped in a standard retryable error
// which we don't want, so parse it with a looser schema initially and then the stricter schema afterwards.
const invoiceItemQueryRecordSchema = subscriptionInvoiceItemSchema.extend({
	ChargeAmount: z.number(),
	TaxAmount: z.number(),
});

// Long enough to include the invoice for the current period of an annual subscription, which is the longest
// billing period, while leaving out the rest of a long-standing subscription's history
const historyMonths = 13;

/**
 * The subscription's invoice items charged in the last 13 months.
 */
export async function getSubscriptionInvoiceItems(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	today: Dayjs,
): Promise<SubscriptionInvoiceItem[]> {
	const since = today
		.subtract(historyMonths, 'month')
		.format('YYYY-MM-DDT00:00:00');
	const records = await doQueryWithPageLimit(
		zuoraClient,
		zoql`select Id, InvoiceId, ChargeDate, ChargeAmount, TaxAmount, ServiceStartDate, ServiceEndDate, ProductName, ChargeName, AppliedToInvoiceItemId from InvoiceItem where SubscriptionNumber = ${subscriptionNumber} and ChargeDate >= ${since}`,
		invoiceItemQueryRecordSchema,
		1,
	);
	return records.map((record) => subscriptionInvoiceItemSchema.parse(record));
}
