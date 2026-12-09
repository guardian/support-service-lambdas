import dayjs from 'dayjs';
import utcPlugin from 'dayjs/plugin/utc';
import { z } from 'zod';
import {
	getBillingPreview,
	getOrderedInvoiceTotals,
	itemsForSubscription,
	toSimpleInvoiceItems,
} from '@modules/zuora/billingPreview';
import { doQuery, zoql } from '@modules/zuora/query';
import { zuoraDateFormat } from '@modules/zuora/utils';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { isDiscountRatePlan } from './classifyNotice';

dayjs.extend(utcPlugin);

export type Payment = { date: string; amount: number };

const optionalString = z
	.string()
	.nullish()
	.transform((value) => (value === '' || value === null ? undefined : value));

// Only the fields the emails need, so accounts that don't match the shared account schema still parse
export const reminderAccountSchema = z
	.object({
		basicInfo: z.object({
			IdentityId__c: optionalString,
			sfContactId__c: optionalString,
		}),
		billingAndPayment: z.object({ currency: z.string() }),
		billToContact: z.object({
			firstName: z.string(),
			workEmail: optionalString,
		}),
	})
	.transform(({ basicInfo, billingAndPayment, billToContact }) => ({
		identityId: basicInfo.IdentityId__c,
		sfContactId: basicInfo.sfContactId__c,
		currency: billingAndPayment.currency,
		firstName: billToContact.firstName,
		emailAddress: billToContact.workEmail,
	}));
export type ReminderAccount = z.infer<typeof reminderAccountSchema>;

export const getReminderAccount = (
	zuoraClient: ZuoraClient,
	accountNumber: string,
): Promise<ReminderAccount> =>
	zuoraClient.get(`v1/accounts/${accountNumber}`, reminderAccountSchema);

// Holiday and delivery credits are one-off reductions, so they would distort the regular payment amounts
const isCredit = (chargeName: string) =>
	/holiday credit|delivery-problem credit/i.test(chargeName);

const roundToPence = (amount: number) => Math.round(amount * 100) / 100;

// The payments from the billing date onwards, in date order
export async function getUpcomingPayments(
	zuoraClient: ZuoraClient,
	accountNumber: string,
	subscriptionNumber: string,
	billingDate: string,
): Promise<Payment[]> {
	const billing = dayjs.utc(billingDate);
	// long enough to include the payment after next for an annual subscription
	const preview = await getBillingPreview(
		zuoraClient,
		billing.add(13, 'month'),
		accountNumber,
	);
	const items = itemsForSubscription(subscriptionNumber)(preview).filter(
		(item) => !isCredit(item.chargeName),
	);
	if (items.length === 0) {
		return [];
	}
	return getOrderedInvoiceTotals(toSimpleInvoiceItems(items))
		.map(({ date, total }) => ({
			date: zuoraDateFormat(dayjs.utc(date)),
			amount: roundToPence(total),
		}))
		.filter(({ date }) => !dayjs.utc(date).isBefore(billing));
}

const invoiceItemsSchema = z.object({
	records: z
		.array(
			z.object({
				ChargeName: z.string(),
				ChargeAmount: z.number(),
				TaxAmount: z.number(),
			}),
		)
		.default([]),
});

// The amount invoiced for a subscription's billing period starting on a date, or undefined if nothing was invoiced
export async function getInvoicedPayment(
	zuoraClient: ZuoraClient,
	subscriptionNumber: string,
	date: string,
): Promise<Payment | undefined> {
	const { records } = await doQuery(
		zuoraClient,
		zoql`select ChargeName, ChargeAmount, TaxAmount from InvoiceItem where SubscriptionNumber = ${subscriptionNumber} and ServiceStartDate = ${date}`,
		invoiceItemsSchema,
	);
	const items = records.filter((item) => !isCredit(item.ChargeName));
	if (items.length === 0) {
		return undefined;
	}
	return {
		date,
		amount: roundToPence(
			items.reduce(
				(total, item) => total + item.ChargeAmount + item.TaxAmount,
				0,
			),
		),
	};
}

// Before the bill run on the billing date, a product charge's processed-through date is the start of its current period,
// i.e. the previous billing date. Removed plans are included as a replacement plan, e.g. after a price rise, has none until it bills.
export function previousBillingDate(
	ratePlans: Array<{
		productName: string;
		ratePlanCharges: Array<{ processedThroughDate: Date | null }>;
	}>,
	billingDate: string,
): string | undefined {
	const billing = dayjs.utc(billingDate);
	const dates = ratePlans
		.filter((ratePlan) => !isDiscountRatePlan(ratePlan))
		.flatMap((ratePlan) => ratePlan.ratePlanCharges)
		.map((charge) => charge.processedThroughDate)
		.filter((date): date is Date => date !== null)
		.map((date) => dayjs.utc(date))
		.filter((date) => date.isBefore(billing));
	const latest = dates.reduce<dayjs.Dayjs | undefined>(
		(acc, date) => (acc === undefined || date.isAfter(acc) ? date : acc),
		undefined,
	);
	return latest && zuoraDateFormat(latest);
}
