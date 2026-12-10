import { z } from 'zod';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import { doQueryWithPageLimit, zoql } from '@modules/zuora/query';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import type { PaymentFailedEmailData } from '../paymentFailedEmail';
import { PermanentError } from '../permanentError';

async function queryOne<T>(
	zuoraClient: ZuoraClient,
	query: string,
	recordSchema: z.ZodType<T>,
): Promise<T> {
	const records = await doQueryWithPageLimit(
		zuoraClient,
		query,
		recordSchema,
		1,
	);
	const [record] = records;
	if (records.length !== 1 || record === undefined) {
		throw new PermanentError(
			`Expected one record, got ${records.length}: ${query}`,
		);
	}
	return record;
}

const accountSchema = z.object({
	sfContactId__c: z.string().nullable().optional(),
	BillToId: z.string(),
});

const contactSchema = z.object({
	WorkEmail: z.string().nullable().optional(),
	FirstName: z.string(),
	LastName: z.string(),
});

const invoiceItemSchema = z.object({
	ProductName: z.string(),
	ChargeAmount: z.number(),
});

/**
 * Reads the email fields when sending, rather than when the workflow starts, as up to 14 days can pass.
 */
export async function getPaymentFailedEmailData(
	zuoraClient: ZuoraClient,
	{
		subscriptionNumber,
		accountNumber,
		unpaidInvoiceId,
	}: {
		subscriptionNumber: SubscriptionNumber;
		accountNumber: string;
		unpaidInvoiceId: string;
	},
): Promise<PaymentFailedEmailData> {
	const account = await queryOne(
		zuoraClient,
		zoql`select sfContactId__c, BillToId from Account where AccountNumber = ${accountNumber}`,
		accountSchema,
	);
	const contact = await queryOne(
		zuoraClient,
		zoql`select WorkEmail, FirstName, LastName from Contact where Id = ${account.BillToId}`,
		contactSchema,
	);
	if (!contact.WorkEmail) {
		throw new PermanentError('The account has no email address');
	}
	if (!account.sfContactId__c) {
		throw new PermanentError('The account has no Salesforce contact');
	}
	const invoiceItems = await doQueryWithPageLimit(
		zuoraClient,
		zoql`select ProductName, ChargeAmount from InvoiceItem where InvoiceId = ${unpaidInvoiceId} and SubscriptionNumber = ${subscriptionNumber}`,
		invoiceItemSchema,
		1,
	);
	const charge = invoiceItems.find(({ ChargeAmount }) => ChargeAmount > 0);
	if (charge === undefined) {
		throw new PermanentError(`Invoice ${unpaidInvoiceId} has no charges`);
	}

	return {
		subscriptionNumber,
		sfContactId: account.sfContactId__c,
		emailAddress: contact.WorkEmail,
		firstName: contact.FirstName,
		lastName: contact.LastName,
		product: charge.ProductName,
	};
}
