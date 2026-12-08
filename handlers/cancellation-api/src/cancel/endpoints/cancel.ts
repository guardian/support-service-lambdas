import { createRoute, defineOpenAPIRoute, z } from '@hono/zod-openapi';
import dayjs from 'dayjs';
import { buildEmailMessage, DataExtensionNames } from '@modules/email/email';
import { ValidationError } from '@modules/errors';
import { logger } from '@modules/logger/logger';
import {
	type JsonRequest,
	withJsonHandler,
} from '@modules/routing/withJsonHandler';
import {
	type SubscriptionAndAccount,
	withSubscription,
} from '@modules/routing/withMMAIdentityCheck';
import { runAllOrThrow } from '@modules/runAllOrThrow';
import { cancelSubscription } from '@modules/zuora/orders/cancelSubscription';
import { updateSubscription } from '@modules/zuora/subscription';
import { zuoraDateFormat } from '@modules/zuora/utils';
import type { CancellationServices } from '..';
import { disableCancellationAutoPay } from '../cancellationAutoPay';
import {
	type CancellationTiming,
	getPaymentBasedCancellationTiming,
} from '../cancellationDates';
import { getCancellationDecision } from '../cancellationRules/cancellationCatalog';
import { getCurrentCancellationPlan } from '../getCurrentCancellationPlan';
import {
	type CancellationResponse,
	cancellationResponses,
	identityHeadersSchema,
	subscriptionPathSchema,
	toCancellationResponse,
} from './cancellationContract';

export async function cancelHandler(
	services: CancellationServices,
	request: JsonRequest<typeof route>,
	{ subscription, account }: SubscriptionAndAccount,
): Promise<CancellationResponse> {
	if (subscription.status === 'Cancelled') {
		throw new Error('Subscription is already cancelled');
	}
	const now = services.now();
	const today = now.startOf('day');
	const plan = getCurrentCancellationPlan(services, subscription, today);
	if (plan?.productKey === 'SupporterPlus') {
		throw new ValidationError('S+ execute cancellation is todo in the next PR');
	}
	const { backdate, outcome } = getCancellationDecision(
		plan,
		subscription.LastPlanAddedDate__c,
		today,
	);
	const subscriptionNumber = request.params.subscriptionNumber;
	let timing: CancellationTiming;
	if (backdate !== undefined) {
		// cooling off refund
		timing = {
			effectiveDate: backdate,
			workflowTrigger: 'Backdate-Product',
		};
	} else if (plan === undefined) {
		// free trial or before first delivery
		timing = { effectiveDate: today };
	} else {
		// normal forward dated
		// need to check for possible payment failure
		timing = await getPaymentBasedCancellationTiming(services.zuoraClient, {
			subscriptionNumber,
			charges: Object.values(plan.ratePlanCharges),
			gateway: account.billingAndPayment.paymentGateway,
			now,
		});
	}

	await updateSubscription(services.zuoraClient, subscriptionNumber, {
		CancellationReason__c: 'Customer',
		UserCancellationReason__c: request.body.reason,
	});

	const orderNumber = await cancelSubscription(services.zuoraClient, {
		accountNumber: subscription.accountNumber,
		subscriptionNumber,
		orderDate: today,
		cancellationEffectiveDate: timing.effectiveDate,
		termEndDate: dayjs(subscription.termEndDate),
	});
	logger.log('Cancellation order completed', { orderNumber });

	const { workflowTrigger } = timing;
	await runAllOrThrow(`Post-cancellation actions for order ${orderNumber}`, {
		...(plan && workflowTrigger
			? {
					'refund workflow start': () =>
						services.startRefundWorkflow(
							{
								subscriptionNumber,
								accountNumber: subscription.accountNumber,
								cancellationOrderNumber: orderNumber,
								cancellationBillingDate: zuoraDateFormat(today),
								refundDue: outcome.type === 'immediate' && outcome.willRefund,
							},
							{ product: plan.productKey, trigger: workflowTrigger },
						),
				}
			: {}),
		'AutoPay update': () =>
			disableCancellationAutoPay(
				services.zuoraClient,
				subscription.accountNumber,
				subscriptionNumber,
				today,
			),
		'confirmation email': () =>
			services.sendEmail(
				buildEmailMessage(
					account.billToContact.workEmail,
					DataExtensionNames.subscriptionCancelledEmail,
					{
						first_name: account.billToContact.firstName,
						last_name: account.billToContact.lastName,
						product_type: plan?.productKey ?? 'Subscription',
					},
					{ IdentityUserId: account.basicInfo.identityId },
				),
			),
		'cancellation event': () =>
			services.subscriptionEvents.publishCancellationEvent({
				subscriptionNumber,
				orderNumber,
				allowUserNotifications: true,
			}),
	});
	return toCancellationResponse(outcome);
}

const route = createRoute({
	method: 'post',
	path: '/subscriptions/{subscriptionNumber}/cancel',
	operationId: 'cancelSubscription',
	summary: 'Cancel subscription',
	description:
		'Cancel the subscription and return its intended cancellation timing and whether a refund is planned.',
	security: [{ apiKey: [] }],
	request: {
		params: subscriptionPathSchema,
		headers: identityHeadersSchema,
		body: {
			required: true,
			content: {
				'application/json': {
					schema: z.strictObject({
						reason: z.string().trim().min(1),
					}),
				},
			},
		},
	},
	responses: cancellationResponses,
});

export const cancelEndpoint = defineOpenAPIRoute({
	route,
	handler: withJsonHandler(withSubscription(cancelHandler, 'current-segment')),
});
