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
import type { CancellationServices } from '..';
import { disableCancellationAutoPay } from '../cancellationAutoPay';
import { getPaidPeriodEnd, getUnpaidPeriodStart } from '../cancellationDates';
import { getCancellationProduct } from '../getCancellationProduct';
import {
	type CancellationResponse,
	cancellationResponses,
	identityHeadersSchema,
	subscriptionPathSchema,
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
	if (
		getCancellationProduct(services, subscription, today) !== 'Contribution'
	) {
		throw new ValidationError(
			'Cancellation is currently only supported for recurring contributions',
		);
	}
	const subscriptionNumber = request.params.subscriptionNumber;
	const unpaidPeriodStart = await getUnpaidPeriodStart(
		services.zuoraClient,
		subscriptionNumber,
		account.basicInfo.id,
		now,
	);
	const zuoraCancellationDate =
		unpaidPeriodStart ??
		(await getPaidPeriodEnd(services, subscriptionNumber, now)) ??
		today; // if the sub hasn't been invoiced, cancel in zuora today

	await disableCancellationAutoPay(
		services.zuoraClient,
		subscription.accountNumber,
		subscriptionNumber,
		today,
	);
	await updateSubscription(services.zuoraClient, subscriptionNumber, {
		CancellationReason__c: 'Customer',
		UserCancellationReason__c: request.body.reason,
	});

	const orderNumber = await cancelSubscription(services.zuoraClient, {
		accountNumber: subscription.accountNumber,
		subscriptionNumber,
		orderDate: today,
		cancellationEffectiveDate: zuoraCancellationDate,
		termEndDate: dayjs(subscription.termEndDate),
	});
	logger.log('Cancellation order completed', { orderNumber });

	await runAllOrThrow(`Post-cancellation actions for order ${orderNumber}`, {
		'confirmation email': () =>
			services.sendEmail(
				buildEmailMessage(
					account.billToContact.workEmail,
					DataExtensionNames.subscriptionCancelledEmail,
					{
						first_name: account.billToContact.firstName,
						last_name: account.billToContact.lastName,
						product_type: 'Contribution',
						cancellation_effective_date:
							zuoraCancellationDate.format('D MMMM YYYY'),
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
	return { type: 'immediate', willRefund: false };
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
	handler: withJsonHandler(withSubscription(cancelHandler)),
});
