import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { z } from 'zod';
import type { SubscriptionNumber } from './identifiers';
import { doQueryWithPageLimit, zoql } from './query';
import type { ZuoraClient } from './zuoraClient';

// taken from unmerged PR #3960
// Adapted from invoiceServiceStartDate: moved to modules/zuora, reads start dates,
// uses an explicit page limit and returns no items for unrelated invoices instead of PermanentError.
// Dates are strictly validated and transformed to Dayjs at the input boundary.
const invoiceServiceStartSchema = z.object({
	ServiceStartDate: z.iso.date().transform((value) => dayjs(value)),
});

// taken from unmerged PR #3960
// The refund helper can delegate its read here, retaining its earliest-date selection
// and no-items error. This helper deliberately permits no items for account traversal.
export async function getInvoiceServiceStartDates(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	invoiceId: string,
): Promise<Dayjs[]> {
	const records = await doQueryWithPageLimit(
		zuoraClient,
		zoql`SELECT ServiceStartDate FROM InvoiceItem WHERE InvoiceId = ${invoiceId} AND SubscriptionNumber = ${subscriptionNumber}`,
		invoiceServiceStartSchema,
		1,
	);
	return records.map(({ ServiceStartDate }) => ServiceStartDate);
}
