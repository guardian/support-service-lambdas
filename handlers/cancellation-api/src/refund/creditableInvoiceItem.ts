import { z } from 'zod';
import { penceSchema } from './money';

// An invoice item and its tax lines, with the amount left to credit on each (net of earlier adjustments)
export const creditableInvoiceItemSchema = z.object({
	id: z.string(),
	availableToCreditAmount: penceSchema,
	taxationItems: z.object({
		data: z.array(
			z.object({
				id: z.string(),
				availableToCreditAmount: penceSchema,
			}),
		),
	}),
});

export type CreditableInvoiceItem = z.output<
	typeof creditableInvoiceItemSchema
>;
