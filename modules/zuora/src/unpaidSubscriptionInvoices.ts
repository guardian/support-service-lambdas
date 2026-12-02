import type { Dayjs } from 'dayjs';
import { z } from 'zod';
import type { SubscriptionNumber } from './identifiers';
import { getInvoiceServiceStartDates } from './invoiceServiceStartDates';
import { doQueryWithPageLimit, zoql } from './query';
import type { ZuoraClient } from './zuoraClient';

const invoiceSchema = z.object({
	Id: z.string().min(1),
});

export type UnpaidSubscriptionInvoice = {
	id: string;
	serviceStartDates: Dayjs[];
};

export async function getUnpaidSubscriptionInvoices(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	accountId: string,
	today: Dayjs,
): Promise<UnpaidSubscriptionInvoice[]> {
	const since = today.subtract(13, 'month').format('YYYY-MM-DD');
	const invoices = await doQueryWithPageLimit(
		zuoraClient,
		zoql`SELECT Id FROM Invoice WHERE AccountId = ${accountId} AND InvoiceDate >= ${since} AND Status = 'Posted' AND Balance > 0`,
		invoiceSchema,
		1,
	);
	const withServiceDates = await Promise.all(
		invoices.map(async ({ Id }) => ({
			id: Id,
			serviceStartDates: await getInvoiceServiceStartDates(
				zuoraClient,
				subscriptionNumber,
				Id,
			),
		})),
	);
	return withServiceDates.filter(
		({ serviceStartDates }) => serviceStartDates.length > 0,
	);
}
