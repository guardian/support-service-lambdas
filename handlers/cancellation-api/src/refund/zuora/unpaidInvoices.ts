import { z } from 'zod';
import { doQueryWithPageLimit, zoqlString } from '@modules/zuora/query';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';

const invoiceBalanceRecordSchema = z.object({
	Id: z.string(),
	Balance: z.number(),
});

/**
 * The invoices, out of invoiceIds, that still have a balance to pay.
 */
export async function getUnpaidInvoiceIds(
	zuoraClient: ZuoraClient,
	invoiceIds: string[],
): Promise<string[]> {
	if (invoiceIds.length === 0) {
		return [];
	}
	const records = await doQueryWithPageLimit(
		zuoraClient,
		`select Id, Balance from Invoice where ${invoiceIds.map((id) => `Id = ${zoqlString(id)}`).join(' or ')}`,
		invoiceBalanceRecordSchema,
		1,
	);
	return records.filter(({ Balance }) => Balance > 0).map(({ Id }) => Id);
}
