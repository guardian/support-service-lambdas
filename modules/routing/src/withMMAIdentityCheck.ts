import type {
	APIGatewayProxyEvent,
	APIGatewayProxyEventHeaders,
	APIGatewayProxyResult,
} from 'aws-lambda';
import { ValidationError } from '@modules/errors';
import { logger } from '@modules/logger/logger';
import type { Handler, RequestContext } from '@modules/routing/router';
import type { Stage } from '@modules/stage';
import { getAccount } from '@modules/zuora/account';
import { ZuoraError } from '@modules/zuora/errors/zuoraError';
import { getSubscription } from '@modules/zuora/subscription';
import { zuoraSubscriptionSchema } from '@modules/zuora/types/objects';
import type {
	ZuoraAccount,
	ZuoraSubscription,
} from '@modules/zuora/types/objects';
import { ZuoraClient } from '@modules/zuora/zuoraClient';

export type SubscriptionAndAccount = {
	subscription: ZuoraSubscription;
	account: ZuoraAccount;
};

export function withSubscription<
	Services extends { zuoraClient: ZuoraClient },
	Request extends {
		params: { subscriptionNumber: string };
		headers: { 'x-identity-id'?: string };
	},
	Result,
>(
	handler: (
		services: Services,
		request: Request,
		context: SubscriptionAndAccount,
	) => Promise<Result>,
	chargeDetail?: 'current-segment',
): (services: Services, request: Request) => Promise<Result> {
	return async (services, request) => {
		const context = await loadMmaSubscription(
			services.zuoraClient,
			request.params.subscriptionNumber,
			request.headers,
			chargeDetail,
		);
		return handler(services, request, context);
	};
}

export function assertIdentityIdMatches(
	account: ZuoraAccount,
	headers: APIGatewayProxyEventHeaders,
) {
	const identityIdFromRequest = headers['x-identity-id'];
	logger.log(`Checking subscription is owned by the currently logged in user`);
	if (
		identityIdFromRequest &&
		account.basicInfo.identityId !== identityIdFromRequest
	) {
		throw new ValidationError(
			`Subscription does not belong to identity ID ${identityIdFromRequest}`,
		);
	}
	logger.log(`Subscription is owned by identity user ${identityIdFromRequest}`);
}

async function loadMmaSubscription(
	zuoraClient: ZuoraClient,
	subscriptionNumber: string,
	headers: APIGatewayProxyEventHeaders,
	chargeDetail?: 'current-segment',
): Promise<SubscriptionAndAccount> {
	logger.mutableAddContext(subscriptionNumber);
	logger.log('Getting the subscription and account details from Zuora');
	const subscription = await getSubscription(
		zuoraClient,
		subscriptionNumber,
		zuoraSubscriptionSchema,
		chargeDetail,
	).catch((error: unknown) => {
		if (
			error instanceof ZuoraError &&
			error.zuoraErrorDetails.length > 0 &&
			error.zuoraErrorDetails.every(({ code }) => code === '50000040')
		) {
			logger.log('Subscription lookup did not find a subscription', error);
			throw new ValidationError(
				`Subscription does not belong to identity ID ${headers['x-identity-id']}`,
			);
		}
		throw error;
	});
	const account = await getAccount(zuoraClient, subscription.accountNumber);
	assertIdentityIdMatches(account, headers);
	return { subscription, account };
}

export const withMMAIdentityCheck =
	<TPath, TBody>(
		stage: Stage,
		handler: (
			body: TBody,
			zuoraClient: ZuoraClient,
			subscription: ZuoraSubscription,
			account: ZuoraAccount,
			path: TPath,
			context?: RequestContext,
		) => Promise<APIGatewayProxyResult>,
		extractSubscriptionNumber: (parsed: { path: TPath; body: TBody }) => string,
	): Handler<Pick<APIGatewayProxyEvent, 'headers'>, TPath, TBody> =>
	async (
		event: Pick<APIGatewayProxyEvent, 'headers'>,
		path: TPath,
		body: TBody,
		context?: RequestContext,
	): Promise<APIGatewayProxyResult> => {
		const zuoraClient = await ZuoraClient.create(stage);
		const subscriptionNumber = extractSubscriptionNumber({ path, body });
		const { subscription, account } = await loadMmaSubscription(
			zuoraClient,
			subscriptionNumber,
			event.headers,
		);
		return await handler(
			body,
			zuoraClient,
			subscription,
			account,
			path,
			context,
		);
	};
