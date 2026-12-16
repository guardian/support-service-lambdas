import { z } from 'zod';
import { EventBridgeService } from '@modules/aws/eventBridgeService';
import type { EmailMessageWithUserId } from '@modules/email/email';
import { sendEmail } from '@modules/email/email';
import { GuardianSubscriptionParser } from '@modules/guardian-subscription/guardianSubscriptionParser';
import { logger } from '@modules/logger/logger';
import { getProductCatalogFromApi } from '@modules/product-catalog/api';
import {
	type ApiDefinition,
	ApiGatewayHandler,
} from '@modules/routing/apiGatewayHandler';
import type { HandlerEnv } from '@modules/routing/lambdaHandler';
import { SubscriptionEventService } from '@modules/subscription-events/producer/subscriptionEventService';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getZuoraCatalogFromS3 } from '@modules/zuora-catalog/S3';
import { cancelEndpoint } from './endpoints/cancel';
import { previewEndpoint } from './endpoints/preview';
import {
	createRefundWorkflowStarter,
	type StartRefundWorkflow,
} from './startRefundWorkflow';

export const configSchema = z.void();

export const api: ApiDefinition<CancellationServices> = {
	info: {
		title: 'Cancellation API',
		version: '0.1.0',
		description: 'Preview and cancel subscriptions.',
	},
	routes: [previewEndpoint, cancelEndpoint],
};

// main entry point from AWS lambda
export const handler = ApiGatewayHandler(
	configSchema,
	api,
	buildCancellationServices,
);

export type CancellationServices = {
	zuoraClient: ZuoraClient;
	subscriptionParser: Pick<
		GuardianSubscriptionParser,
		'toGuardianSubscription'
	>;
	now: HandlerEnv<void>['now'];
	startRefundWorkflow: StartRefundWorkflow;
	sendEmail: (message: EmailMessageWithUserId) => Promise<unknown>;
	subscriptionEvents: Pick<
		SubscriptionEventService,
		'publishCancellationEvent'
	>;
};

export async function buildCancellationServices({
	stage,
	now,
}: HandlerEnv<void>): Promise<CancellationServices> {
	const [zuoraClient, productCatalog, zuoraCatalog] = await Promise.all([
		ZuoraClient.create(stage),
		getProductCatalogFromApi(stage),
		getZuoraCatalogFromS3(stage),
	]);
	return {
		zuoraClient,
		subscriptionParser: new GuardianSubscriptionParser(
			zuoraCatalog,
			productCatalog,
		),
		now,
		startRefundWorkflow: createRefundWorkflowStarter(stage),
		sendEmail: (message) => sendEmail(stage, message, logger.log.bind(logger)),
		subscriptionEvents: new SubscriptionEventService(
			EventBridgeService.create(),
			stage,
			'lambda:cancellation-api',
		),
	};
}
