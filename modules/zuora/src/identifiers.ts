import { z } from 'zod';

/**
 * Branded identifiers for Zuora's `subscriptionNumber`/`orderNumber`/`accountNumber` fields.
 *
 * Not all subscription/order numbers start with a fixed prefix (e.g. `A-S`/`O-`),
 * so the only constraint enforced is "alphanumeric, optionally with hyphens, no
 * whitespace or other special characters" - unlike `zuoraCatalogSchema.ts`'s
 * `zuoraIdSchema` (fixed-format 32-char lowercase hex), which this otherwise
 * follows the same factory pattern as.
 */
const zuoraNumberSchema = z
	.string()
	.regex(/^[A-Za-z0-9-]+$/, 'must be alphanumeric, optionally with hyphens');

export const subscriptionNumberSchema =
	zuoraNumberSchema.brand<'SubscriptionNumber'>();
export const orderNumberSchema = zuoraNumberSchema.brand<'OrderNumber'>();
export const accountNumberSchema = zuoraNumberSchema.brand<'AccountNumber'>();

export type SubscriptionNumber = z.infer<typeof subscriptionNumberSchema>;
export type OrderNumber = z.infer<typeof orderNumberSchema>;
export type AccountNumber = z.infer<typeof accountNumberSchema>;
