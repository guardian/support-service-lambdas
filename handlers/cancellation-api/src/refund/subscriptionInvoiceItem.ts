import { z } from 'zod';
import { penceSchema } from './money';

export const subscriptionInvoiceItemSchema = z.object({
	Id: z.string(),
	InvoiceId: z.string(),
	ChargeDate: z.string(),
	ServiceStartDate: z.iso.date().optional(),
	ServiceEndDate: z.iso.date().nullish(),
	ProductName: z.string().nullish(),
	ChargeAmount: penceSchema,
	TaxAmount: penceSchema,
});

export type SubscriptionInvoiceItem = z.output<
	typeof subscriptionInvoiceItemSchema
>;
