import { createRoute, defineOpenAPIRoute, z } from '@hono/zod-openapi';
import dayjs, { type Dayjs } from 'dayjs';
import { buildEmailMessage, DataExtensionNames } from '@modules/email/email';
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
import { runAllOrThrow } from '@modules/runAllOrThrow';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import { cancelSubscription } from '@modules/zuora/orders/cancelSubscription';
import type { AccountPaymentGateway } from '@modules/zuora/paymentMethodFromGateway';
import { updateSubscription } from '@modules/zuora/subscription';
import type { RatePlanCharge } from '@modules/zuora/types';
import { zuoraDateFormat } from '@modules/zuora/utils';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import type { CancellationServices } from '..';
import { disableCancellationAutoPay } from '../cancellationAutoPay';
import {
	type CancellationDecision,
	type CancellationOutcome,
	getCancellationDecision,
} from '../cancellationRules/cancellationCatalog';
import { getCurrentCancellationPlan } from '../getCurrentCancellationPlan';
import {
	getRecentInvoiceSummary,
	type RecentInvoiceSummary,
} from '../getRecentInvoiceSummary';
import {
	type CancellationTiming,
	getPaymentBasedCancellationTiming,
} from '../paymentBasedCancellationTiming';
import {
	applyDmccaRulesSchema,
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
	// get the cancellation from the business rule
	const ruleDecision = await getCancellationDecision(plan, today, {
		subscription,
		account,
		applyDmccaRules,
		recentInvoices,
	});
	const { reason } = request.body;
	if (reason === undefined && ruleDecision.requireReason !== false) {
		throw new ValidationError('Cancellation reason is required');
	}
	// now refine the cancellation based on payment failure
	const { effectiveDate, workflowTrigger, customerOutcome } =
		await resolveCancellation(services.zuoraClient, {
			subscriptionNumber,
			charges: Object.values(plan?.ratePlanCharges ?? {}),
			ruleDecision,
			gateway: account.billingAndPayment.paymentGateway,
			now,
			recentInvoices,
		});

	await updateSubscription(services.zuoraClient, subscriptionNumber, {
		CancellationReason__c: 'Customer',
		...(reason === undefined ? {} : { UserCancellationReason__c: reason }),
	});

	const orderNumber = await cancelSubscription(services.zuoraClient, {
		accountNumber: subscription.accountNumber,
		subscriptionNumber,
		orderDate: today,
		cancellationEffectiveDate: effectiveDate,
		termEndDate: dayjs(subscription.termEndDate),
	});
	logger.log('Cancellation order completed', { orderNumber });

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
								cancellationEffectiveDate: zuoraDateFormat(effectiveDate),
								refundDue:
									customerOutcome.type === 'immediate' &&
									customerOutcome.willRefund,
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
					subscription.ratePlans.some(
						({ ratePlanName }) => ratePlanName === 'Sunday',
					)
						? DataExtensionNames.subscriptionCancelledEmailObserver
						: DataExtensionNames.subscriptionCancelledEmail,
					{
						first_name: account.billToContact.firstName,
						last_name: account.billToContact.lastName,
						product_type: ruleDecision.emailProductType,
						...(customerOutcome.type === 'scheduled'
							? {
									cancellation_effective_date:
										customerOutcome.accessEndDate.format('D MMMM YYYY'),
								}
							: {}),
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
	return toCancellationResponse(customerOutcome);
}

async function resolveCancellation(
	zuoraClient: ZuoraClient,
	{
		subscriptionNumber,
		charges,
		ruleDecision: { zuoraTiming, customerOutcome: ruleOutcome },
		gateway,
		now,
		recentInvoices,
	}: {
		subscriptionNumber: SubscriptionNumber;
		charges: RatePlanCharge[];
		ruleDecision: CancellationDecision;
		gateway: AccountPaymentGateway;
		now: Dayjs;
		recentInvoices: Lazy<RecentInvoiceSummary>;
	},
): Promise<CancellationTiming & { customerOutcome: CancellationOutcome }> {
	switch (zuoraTiming.type) {
		case 'cancelToday': {
			const effectiveDate = now.startOf('day');
			return {
				effectiveDate,
				customerOutcome: resolveCustomerOutcome(ruleOutcome, effectiveDate),
			};
		}
		case 'backdate': {
			const { effectiveDate } = zuoraTiming;
			return {
				effectiveDate,
				workflowTrigger: 'Backdate-Product',
				customerOutcome: resolveCustomerOutcome(ruleOutcome, effectiveDate),
			};
		}
		case 'paymentFailureSensitive': {
			const { effectiveDate, workflowTrigger, inPaymentFailure } =
				await getPaymentBasedCancellationTiming(zuoraClient, {
					subscriptionNumber,
					charges,
					gateway,
					now,
					recentInvoices: await recentInvoices.get(),
				});
			return {
				effectiveDate,
				workflowTrigger,
				customerOutcome: inPaymentFailure
					? { type: 'immediate', willRefund: false }
					: resolveCustomerOutcome(ruleOutcome, effectiveDate),
			};
		}
	}
}

function resolveCustomerOutcome(
	ruleOutcome: CancellationDecision['customerOutcome'],
	effectiveDate: Dayjs,
): CancellationOutcome {
	return ruleOutcome.type === 'scheduled'
		? { type: 'scheduled', accessEndDate: effectiveDate }
		: ruleOutcome;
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
						reason: z
							.string()
							.trim()
							.min(1)
							.optional()
							.describe('Required except for Ad Lite subscriptions.'),
						applyDmccaRules: applyDmccaRulesSchema,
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
