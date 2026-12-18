import { z } from 'zod';
import { dateOnlyCodec } from '@modules/zuora/utils/dateOnlyCodec';
import { penceSchema } from './money';

export const subscriptionInvoiceItemSchema = z.object({
	Id: z.string(),
	InvoiceId: z.string(),
	ChargeDate: z.string(),
	ServiceStartDate: dateOnlyCodec,
	ServiceEndDate: dateOnlyCodec,
	ProductName: z.string().nullish(),
	ChargeName: z.string().nullish(),
	AppliedToInvoiceItemId: z.string().nullish(),
	ChargeAmount: penceSchema,
	TaxAmount: penceSchema,
});

export type SubscriptionInvoiceItem = z.output<
	typeof subscriptionInvoiceItemSchema
>;
