import { z } from 'zod';
import { doQuery, zoqlString } from '@modules/zuora/query';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { PermanentError } from '../permanentError';

const invoiceBalanceQueryResponseSchema = z.object({
	done: z.boolean(),
	records: z
		.array(z.object({ Id: z.string(), Balance: z.number() }))
		.default([]),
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
	const { done, records } = await doQuery(
		zuoraClient,
		`select Id, Balance from Invoice where ${invoiceIds.map((id) => `Id = ${zoqlString(id)}`).join(' or ')}`,
		invoiceBalanceQueryResponseSchema,
	);
	if (!done) {
		throw new PermanentError(`Too many invoices: ${invoiceIds.join(', ')}`);
	}
	return records.filter(({ Balance }) => Balance > 0).map(({ Id }) => Id);
}
