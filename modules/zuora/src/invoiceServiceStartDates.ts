import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { z } from 'zod';
import type { SubscriptionNumber } from './identifiers';
import { doQueryWithPageLimit, zoql } from './query';
import type { ZuoraClient } from './zuoraClient';

const invoiceServiceStartSchema = z.object({
	ServiceStartDate: z.iso.date().transform((value) => dayjs(value)),
});

// Returns no dates if the invoice has no items for the subscription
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
