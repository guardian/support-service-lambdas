import { z } from 'zod';
import { doQueryWithPageLimit, zoqlString } from '@modules/zuora/query';
import { dateOnlyCodec } from '@modules/zuora/utils/dateOnlyCodec';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';

const invoiceBalanceRecordSchema = z.object({
	Id: z.string(),
	Amount: z.number(),
	Balance: z.number(),
	InvoiceDate: dateOnlyCodec,
});

/**
 * The invoices, out of invoiceIds, that still have a balance to pay.
 */
export async function getUnpaidInvoiceIds(
	zuoraClient: ZuoraClient,
	invoiceIds: string[],
): Promise<string[]> {
	const records = await getPostedInvoiceBalances(zuoraClient, invoiceIds);
	return records.filter(({ Balance }) => Balance > 0).map(({ Id }) => Id);
}

export async function getPostedInvoiceBalances(
	zuoraClient: ZuoraClient,
	invoiceIds: string[],
) {
	if (invoiceIds.length === 0) {
		return [];
	}
	if (invoiceIds.length > 100) {
		throw new Error('Too many invoice IDs for a single posted-invoice query');
	}
	const filters = invoiceIds.map(
		(id) => `Id = ${zoqlString(id)} and Status = 'Posted'`,
	);
	return doQueryWithPageLimit(
		zuoraClient,
		`select Id, Amount, Balance, InvoiceDate from Invoice where ${filters.join(' or ')}`,
		invoiceBalanceRecordSchema,
		1,
	);
}
