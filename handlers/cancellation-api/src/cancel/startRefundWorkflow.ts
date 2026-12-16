import { randomBytes } from 'node:crypto';
import {
	SFNClient,
	StartExecutionCommand,
	type StartExecutionCommandOutput,
} from '@aws-sdk/client-sfn';
import { GetCallerIdentityCommand, STSClient } from '@aws-sdk/client-sts';
import type { z } from 'zod';
import { awsConfig } from '@modules/aws/config';
import { Lazy } from '@modules/lazy';
import { logger } from '@modules/logger/logger';
import { wrapAwsClient } from '@modules/logger/wrapAwsClient';
import { getIfDefined } from '@modules/nullAndUndefined';
import type { ProductKey } from '@modules/product-catalog/productCatalog';
import type { Stage } from '@modules/stage';
import { refundWorkflowInputSchema } from '../refund/refundWorkflowInput';

export type WorkflowTrigger =
	| 'Backdate-Product'
	| 'Backdate-PaymentFailure'
	| 'Check-DirectDebit';

export type StartRefundWorkflow = (
	input: z.input<typeof refundWorkflowInputSchema>,
	context: { product: ProductKey; trigger: WorkflowTrigger },
) => Promise<void>;

async function getCallerAccountId(): Promise<string> {
	const { Account } = await wrapAwsClient(new STSClient(awsConfig)).send(
		new GetCallerIdentityCommand({}),
	);
	return getIfDefined(Account, 'Missing account ID from AWS caller identity');
}

export function createRefundWorkflowStarter(
	stage: Stage,
	client: {
		send(command: StartExecutionCommand): Promise<StartExecutionCommandOutput>;
	} = wrapAwsClient(new SFNClient(awsConfig)),
	resolveAccountId: () => Promise<string> = getCallerAccountId,
): StartRefundWorkflow {
	const stateMachineArn = new Lazy(async () => {
		const accountId = await resolveAccountId();
		return `arn:aws:states:eu-west-1:${accountId}:stateMachine:cancellation-api-refund-${stage}`;
	}, undefined);
	return async (input, { product, trigger }) => {
		const { executionArn } = await client.send(
			new StartExecutionCommand({
				stateMachineArn: await stateMachineArn.get(),
				name: `${product}-${trigger}-${randomBytes(15).toString('base64url')}`,
				input: JSON.stringify(refundWorkflowInputSchema.parse(input)),
			}),
		);
		logger.log('Started refund workflow', { executionArn, product, trigger });
	};
}
