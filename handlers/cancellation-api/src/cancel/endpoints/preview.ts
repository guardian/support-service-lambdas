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
import { getCurrentCancellationPlan } from '../getCurrentCancellationPlan';
import {
	type CancellationResponse,
	cancellationResponses,
	identityHeadersSchema,
	subscriptionPathSchema,
} from './cancellationContract';

export function previewHandler(
	services: CancellationServices,
	_request: JsonRequest<typeof route>,
	{ subscription }: SubscriptionAndAccount,
): Promise<CancellationResponse> {
	if (subscription.status === 'Cancelled') {
		throw new ValidationError('Subscription is already cancelled');
	}
	const plan = getCurrentCancellationPlan(
		services,
		subscription,
		services.now(),
	);
	if (plan === undefined || plan.productKey === 'Contribution') {
		return Promise.resolve({ type: 'immediate', willRefund: false });
	}
	throw new ValidationError(
		'Cancellation preview is currently only supported for recurring contributions',
	);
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
