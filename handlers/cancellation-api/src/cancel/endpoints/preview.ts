import { createRoute, defineOpenAPIRoute, z } from '@hono/zod-openapi';
import { ValidationError } from '@modules/errors';
import { Lazy } from '@modules/lazy';
import { logger } from '@modules/logger/logger';
import {
	type JsonRequest,
	withJsonHandler,
} from '@modules/routing/withJsonHandler';
import {
	type SubscriptionAndAccount,
	withSubscription,
} from '@modules/routing/withMMAIdentityCheck';
import type { CancellationServices } from '..';
import { getCancellationDecision } from '../cancellationRules/cancellationCatalog';
import { getCurrentCancellationPlan } from '../getCurrentCancellationPlan';
import { getRecentInvoiceSummary } from '../getRecentInvoiceSummary';
import {
	findUnpaidInvoiceId,
	getPaidPeriodEnd,
	getUnpaidCancellationOutcome,
} from '../paymentBasedCancellationTiming';
import {
	applyDmccaRulesSchema,
	type CancellationResponse,
	cancellationResponses,
	identityHeadersSchema,
	subscriptionPathSchema,
	toCancellationResponse,
} from './cancellationContract';

export async function previewHandler(
	services: CancellationServices,
	request: JsonRequest<typeof route>,
	{ subscription, account }: SubscriptionAndAccount,
): Promise<CancellationResponse> {
	if (subscription.status === 'Cancelled') {
		throw new ValidationError('Subscription is already cancelled');
	}
	const now = services.now();
	const today = now.startOf('day');
	const plan = getCurrentCancellationPlan(services, subscription, today);
	if (plan !== undefined) {
		logger.mutableAddContext(`${plan.productName} ${plan.productRatePlanKey}`);
	}
	const subscriptionNumber = request.params.subscriptionNumber;
	const applyDmccaRules = request.body.applyDmccaRules === true;
	const recentInvoices = new Lazy(
		() =>
			getRecentInvoiceSummary(services.zuoraClient, subscriptionNumber, today),
		undefined,
	);
	const { customerOutcome, zuoraTiming } = await getCancellationDecision(
		plan,
		today,
		{
			subscription,
			account,
			applyDmccaRules,
			recentInvoices,
		},
	);
	if (customerOutcome.type === 'immediate') {
		return toCancellationResponse(customerOutcome);
	}
	switch (zuoraTiming.type) {
		case 'cancelToday':
			return toCancellationResponse({
				...customerOutcome,
				accessEndDate: today,
			});
		case 'backdate':
			return toCancellationResponse({
				...customerOutcome,
				accessEndDate: zuoraTiming.effectiveDate,
			});
		case 'paymentFailureSensitive': {
			const oldestUnpaidInvoiceId = findUnpaidInvoiceId(
				await recentInvoices.get(),
				today,
			);
			if (oldestUnpaidInvoiceId) {
				return getUnpaidCancellationOutcome();
			}
			const charges = Object.values(plan?.ratePlanCharges ?? {});
			return toCancellationResponse({
				...customerOutcome,
				accessEndDate: getPaidPeriodEnd(charges, now),
			});
		}
	}
}

const route = createRoute({
	method: 'post',
	path: '/subscriptions/{subscriptionNumber}/preview-cancellation',
	operationId: 'previewCancellation',
	summary: 'Preview cancellation',
	description:
		'Return the predicted cancellation timing, whether a refund is planned, and the reason for the outcome.',
	security: [{ apiKey: [] }],
	request: {
		params: subscriptionPathSchema,
		headers: identityHeadersSchema,
		body: {
			required: true,
			content: {
				'application/json': {
					schema: z.strictObject({ applyDmccaRules: applyDmccaRulesSchema }),
				},
			},
		},
	},
	responses: cancellationResponses,
});

export const previewEndpoint = defineOpenAPIRoute({
	route,
	handler: withJsonHandler(withSubscription(previewHandler, 'current-segment')),
});
