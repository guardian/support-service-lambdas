import { z } from '@hono/zod-openapi';
import { identityIdSchema } from '@modules/identity/identityId';
import { apiErrorResponses } from '@modules/routing/apiGatewayHandler';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { zuoraDateFormat } from '@modules/zuora/utils';
import type { CancellationOutcome } from '../cancellationRules/cancellationCatalog';

export const subscriptionPathSchema = z.object({
	subscriptionNumber: subscriptionNumberSchema.openapi({
		param: { name: 'subscriptionNumber', in: 'path' },
		example: 'A-S12345678',
	}),
});

export const identityHeadersSchema = z.object({
	'x-identity-id': identityIdSchema.optional().openapi({
		description:
			'Identity ID supplied by the authenticated manage-frontend service layer. Omitted for trusted CSR/admin callers.',
		example: '123456789',
	}),
});

export const applyDmccaRulesSchema = z.boolean().optional().openapi({
	description:
		'Temporarily opt in to additional DMCCA cooling-off rules for supported products. Omit or set to false to keep existing eligibility.',
	example: true,
});

const cancellationDecisionReasonSchema = z
	.string()
	.min(1)
	.describe('Customer-facing explanation of the cancellation outcome.');

export const cancellationResponseSchema = z
	.discriminatedUnion('type', [
		z.strictObject({
			type: z.literal('immediate'),
			willRefund: z.boolean(),
			reason: cancellationDecisionReasonSchema,
		}),
		z.strictObject({
			type: z.literal('scheduled'),
			accessEndDate: z.iso.date(),
			reason: cancellationDecisionReasonSchema,
		}),
	])
	.openapi('CancellationResponse');

export type CancellationResponse = z.input<typeof cancellationResponseSchema>;

export function toCancellationResponse(
	outcome: CancellationOutcome,
): CancellationResponse {
	return outcome.type === 'scheduled'
		? { ...outcome, accessEndDate: zuoraDateFormat(outcome.accessEndDate) }
		: outcome;
}

export const exampleResponse = {
	type: 'immediate',
	willRefund: false,
	reason: 'Your recurring contribution stops today. No refund is planned.',
} as const;
export const cancellationResponses = {
	200: {
		description:
			'Cancellation timing, whether a refund is planned, and the reason for the outcome.',
		content: {
			'application/json': {
				schema: cancellationResponseSchema,
				example: exampleResponse,
			},
		},
	},
	...apiErrorResponses,
};
