import { createRoute, defineOpenAPIRoute, z } from '@hono/zod-openapi';
import { ValidationError } from '@modules/errors';
import {
	type JsonRequest,
	withJsonHandler,
} from '@modules/routing/withJsonHandler';
import {
	type SubscriptionAndAccount,
	withSubscription,
} from '@modules/routing/withMMAIdentityCheck';
import type { CancellationServices } from '..';
import { findUnpaidInvoiceId } from '../cancellationDates';
import { getCancellationDecision } from '../cancellationRules/cancellationCatalog';
import { getCurrentCancellationPlan } from '../getCurrentCancellationPlan';
import {
	type CancellationResponse,
	cancellationResponses,
	identityHeadersSchema,
	subscriptionPathSchema,
	toCancellationResponse,
} from './cancellationContract';

export async function previewHandler(
	services: CancellationServices,
	request: JsonRequest<typeof route>,
	{ subscription }: SubscriptionAndAccount,
): Promise<CancellationResponse> {
	if (subscription.status === 'Cancelled') {
		throw new ValidationError('Subscription is already cancelled');
	}
	const today = services.now().startOf('day');
	const plan = getCurrentCancellationPlan(services, subscription, today);
	const { outcome } = getCancellationDecision(
		plan,
		subscription.LastPlanAddedDate__c,
		today,
	);
	if (
		outcome.type === 'scheduled' &&
		(await findUnpaidInvoiceId(
			services.zuoraClient,
			request.params.subscriptionNumber,
			today,
		))
	) {
		return { type: 'immediate', willRefund: false };
	}
	return toCancellationResponse(outcome);
}

const route = createRoute({
	method: 'post',
	path: '/subscriptions/{subscriptionNumber}/preview-cancellation',
	operationId: 'previewCancellation',
	summary: 'Preview cancellation',
	description:
		'Return the predicted cancellation timing and whether a refund is planned.',
	security: [{ apiKey: [] }],
	request: {
		params: subscriptionPathSchema,
		headers: identityHeadersSchema,
		body: {
			required: true,
			content: { 'application/json': { schema: z.strictObject({}) } },
		},
	},
	responses: cancellationResponses,
});

export const previewEndpoint = defineOpenAPIRoute({
	route,
	handler: withJsonHandler(withSubscription(previewHandler, 'current-segment')),
});
