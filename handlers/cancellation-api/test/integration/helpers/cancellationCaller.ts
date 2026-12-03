import {
	APIGatewayClient,
	GetApiKeyCommand,
} from '@aws-sdk/client-api-gateway';
import {
	CloudFormationClient,
	ListStackResourcesCommand,
} from '@aws-sdk/client-cloudformation';
import { z } from 'zod';
import { getSingleOrThrow } from '@modules/arrayFunctions';
import { awsConfig } from '@modules/aws/config';
import { logger } from '@modules/logger/logger';
import { createSrApi } from '@modules/routing/apiGatewayHandler';
import type { CancellationServices } from '../../../src/cancel';
import { api } from '../../../src/cancel';
import type { IntegrationConfig } from './integrationConfig';

async function getCodeApiKey(): Promise<string> {
	const cloudFormation = new CloudFormationClient(awsConfig);
	const apiGateway = new APIGatewayClient(awsConfig);
	const keyIds: string[] = [];
	let nextToken: string | undefined;
	do {
		const page = await cloudFormation.send(
			new ListStackResourcesCommand({
				StackName: 'support-CODE-cancellation-api',
				NextToken: nextToken,
			}),
		);
		for (const resource of page.StackResourceSummaries ?? []) {
			if (resource.ResourceType === 'AWS::ApiGateway::ApiKey') {
				keyIds.push(z.string().min(1).parse(resource.PhysicalResourceId));
			}
		}
		nextToken = page.NextToken;
	} while (nextToken);
	const apiKeyId = getSingleOrThrow(
		keyIds,
		(message) =>
			new Error(`Expected one cancellation CODE API key: ${message}`),
	);
	const response = await apiGateway.send(
		new GetApiKeyCommand({ apiKey: apiKeyId, includeValue: true }),
	);
	return z.string().min(1).parse(response.value);
}

export async function createCancellationCaller(
	services: CancellationServices,
	identityId: string,
	target: IntegrationConfig['target'],
) {
	const apiKey = target === 'deployed-code' ? await getCodeApiKey() : undefined;
	const app =
		target === 'local' ? createSrApi(api, services, 'CODE') : undefined;

	return async (subscriptionNumber: string) => {
		const path = `/subscriptions/${subscriptionNumber}/cancel`;
		const request: RequestInit = {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'x-identity-id': identityId,
				...(apiKey ? { 'x-api-key': apiKey } : {}),
			},
			body: JSON.stringify({ reason: 'mma_other' }),
		};
		logger.log('Cancelling integration fixture', {
			subscriptionNumber,
			mode:
				target === 'deployed-code'
					? 'deployed CODE'
					: 'checked-out code with CODE services',
		});
		const response = app
			? await logger.withContext(
					async () => app.request(path, request),
					undefined,
					true,
				)()
			: await fetch(
					`https://cancellation-api-code.support.guardianapis.com${path}`,
					request,
				);
		const body = z.json().parse(await response.json());
		logger.log('Cancellation API response', {
			subscriptionNumber,
			status: response.status,
			body,
		});
		return { status: response.status, body };
	};
}
