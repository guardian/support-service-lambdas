import type { App } from 'aws-cdk-lib';
import { Duration } from 'aws-cdk-lib';
import {
	AccountPrincipal,
	AnyPrincipal,
	Effect,
	Policy,
	PolicyStatement,
	Role,
} from 'aws-cdk-lib/aws-iam';
import { Architecture, Runtime } from 'aws-cdk-lib/aws-lambda';
import { ApiGatewayToSqs } from './cdk/ApiGatewayToSqs';
import {
	AllowBusPutEventsPolicy,
	AllowZuoraOAuthSecretsPolicy,
} from './cdk/policies';
import { SrSqsLambda } from './cdk/SrSqsLambda';
import type { SrStageNames } from './cdk/SrStack';
import { SrStack } from './cdk/SrStack';

export class ZuoraAutoCancel extends SrStack {
	constructor(scope: App, stage: SrStageNames) {
		super(scope, { app: 'zuora-auto-cancel', stack: 'membership', stage });

		const errorImpact =
			'Zuora auto-cancellations are not being processed. Subscriptions with failed payments may not be cancelled.';

		const lambda = new SrSqsLambda(this, 'Lambda', {
			monitoring: { errorImpact },
			dedicatedDeadLetterQueue: true,
			maxReceiveCount: 3,
			visibilityTimeout: Duration.minutes(6), // Must be > Lambda timeout
			maxConcurrency: 5, // Rate-limit concurrent Zuora API calls to avoid 429 errors
			lambdaOverrides: {
				description:
					'Processes auto-cancellation requests from SQS queue (rate-limited)',
				fileName: 'zuora-auto-cancel.jar',
				handler: 'com.gu.autoCancel.AutoCancelSqsHandler::handleRequest',
				runtime: Runtime.JAVA_21,
				architecture: Architecture.ARM_64,
				memorySize: 1536,
				timeout: Duration.minutes(5),
				environment: {
					Stage: this.stage,
					EmailQueueName: `braze-emails-${this.stage}`,
				},
			},
		});

		// IAM Policies
		lambda.addPolicies(
			new AllowZuoraOAuthSecretsPolicy(this),
			new AllowBusPutEventsPolicy(this, 'cancellations-bus'),
			new Policy(this, 'ReadPrivateCredentials', {
				statements: [
					new PolicyStatement({
						actions: ['s3:GetObject'],
						resources: [
							`arn:aws:s3:::gu-reader-revenue-private/membership/support-service-lambdas/${this.stage}/trustedApi-${this.stage}.*.json`,
							`arn:aws:s3:::gu-reader-revenue-private/membership/support-service-lambdas/${this.stage}/exactTarget-${this.stage}.*.json`,
							`arn:aws:s3:::gu-reader-revenue-private/membership/support-service-lambdas/${this.stage}/stripe-${this.stage}.*.json`,
						],
					}),
				],
			}),
			new Policy(this, 'SQSSendToEmailQueue', {
				statements: [
					new PolicyStatement({
						actions: ['sqs:SendMessage', 'sqs:GetQueueUrl'],
						resources: [
							`arn:aws:sqs:${this.region}:${this.account}:braze-emails-${this.stage}`,
						],
					}),
				],
			}),
		);

		const deadLetterQueue = lambda.inputDeadLetterQueue;
		const redriveRole = new Role(this, 'RedriveRole', {
			roleName: `${this.app}-redrive-${this.stage}`,
			assumedBy: new AccountPrincipal(this.account),
		});
		redriveRole.addToPolicy(
			new PolicyStatement({
				actions: [
					'sqs:StartMessageMoveTask',
					'sqs:ListMessageMoveTasks',
					'sqs:CancelMessageMoveTask',
					'sqs:ReceiveMessage',
					'sqs:DeleteMessage',
					'sqs:GetQueueAttributes',
				],
				resources: [deadLetterQueue.queueArn],
			}),
		);
		redriveRole.addToPolicy(
			new PolicyStatement({
				actions: ['sqs:SendMessage'],
				resources: [lambda.inputQueue.queueArn],
			}),
		);
		deadLetterQueue.addToResourcePolicy(
			new PolicyStatement({
				effect: Effect.DENY,
				principals: [new AnyPrincipal()],
				actions: ['sqs:SendMessage'],
				resources: [deadLetterQueue.queueArn],
				conditions: {
					StringNotEqualsIfExists: {
						'aws:PrincipalServiceName': 'sqs.amazonaws.com',
					},
				},
			}),
		);
		deadLetterQueue.addToResourcePolicy(
			new PolicyStatement({
				effect: Effect.DENY,
				principals: [new AnyPrincipal()],
				actions: ['sqs:StartMessageMoveTask', 'sqs:CancelMessageMoveTask'],
				resources: [deadLetterQueue.queueArn],
				conditions: {
					ArnNotEquals: { 'aws:PrincipalArn': redriveRole.roleArn },
				},
			}),
		);

		// API Gateway -> SQS integration (replaces the AutoCancelQueueWriter lambda)
		new ApiGatewayToSqs(this, 'ApiGatewayToSqs', {
			queue: lambda.inputQueue,
			monitoring: { errorImpact },
			apiKeyCallout: {
				path: '/callout',
				legacyRootQueryToken: 'apiToken',
				redriveRole,
			},
		});
	}
}
