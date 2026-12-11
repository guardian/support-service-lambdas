import type { GuStack } from '@guardian/cdk/lib/constructs/core';
import { GuDeveloperPolicyExperimental } from '@guardian/cdk/lib/experimental/constructs/iam/policies';
import { type App } from 'aws-cdk-lib';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import {
	reportBucketName,
	reportPrefixForStage,
	reportStage,
} from '../../handlers/guardian-rulebook/src/reportConfig';
import type { SrQueueName } from './cdk/policies';
import type { SrStageNames } from './cdk/SrStack';
import { SrStack } from './cdk/SrStack';

export class IamPolicies extends SrStack {
	constructor(scope: App, stage: SrStageNames) {
		super(scope, { app: 'iam-policies', stage });

		const friendlyName =
			'Local Development' +
			(stage === 'PROD' ? '' : ` ${stage} (for testing the policy itself)`);

		new GuDeveloperPolicyExperimental(this, 'LocalDevelopmentPolicy', {
			friendlyName,
			grantId: `membership-local-dev`,
			withoutPolicyChecks: true,
			statements: [
				new AllowS3GetPolicy('gu-reader-revenue-private', [
					'*/DEV/*',
					'*/CODE/*',
					'stripe/test-stripe-regular.private.conf',
				]),
				new AllowS3GetPolicy('membership-private', ['DEV/*', 'CODE/*']),
				new AllowCodeParameterStoreReadPolicy(this),
				new AllowCodeSecretsManagerReadPolicy(this),
				// Needed by zuora-catalog / update-catalog-fixtures
				new AllowS3GetPolicy('gu-zuora-catalog', [
					'PROD/Zuora-CODE/catalog.json',
					'PROD/Zuora-PROD/catalog.json',
				]),
				getSupportAdminConsoleBucketPolicy(),
				new AllowDynamoTableFullAccessPolicy(this),
				...getManageFrontendPolicies(this.region, this.account),
				...getSupportFrontendPolicies(this.region, this.account),
				...getPaymentApiPolicies(this.region, this.account),
				new PolicyStatement({
					actions: ['events:PutEvents'],
					resources: [
						`arn:aws:events:${this.region}:${this.account}:event-bus/cancellations-bus-CODE`,
					],
				}),
				new PolicyStatement({
					actions: ['cloudwatch:PutMetricData'],
					resources: ['*'],
				}),
				new AllowS3GetPolicy('contributions-ticker', ['CODE/*']),
				new AllowSqsSendPolicy(this, [
					'braze-emails',
					'supporter-product-data',
				]),
			],
		});

		new GuDeveloperPolicyExperimental(this, 'EmailRemindersCodeReadPolicy', {
			friendlyName:
				'Email reminders CODE' +
				(stage === 'PROD' ? '' : ` ${stage} (for testing the policy itself)`),
			grantId: 'membership-email-reminders-code-read',
			withoutPolicyChecks: true,
			statements: getEmailRemindersCodeReadPolicies(this.region, this.account),
		});

		if (stage === reportStage) {
			const reportObjects = `${reportPrefixForStage(stage)}/*`;
			new GuDeveloperPolicyExperimental(this, 'GuardianRulebookReadPolicy', {
				friendlyName: 'Guardian Rulebook aggregate reports (read only)',
				grantId: 'membership-guardian-rulebook-read',
				// TODO:delete comment - The wildcard includes dated reports, but cannot match any key outside the reports prefix.
				withoutPolicyChecks: true,
				statements: [
					new AllowS3GetPolicy(reportBucketName, [reportObjects]),
					new PolicyStatement({
						actions: ['s3:ListBucket'],
						resources: [`arn:aws:s3:::${reportBucketName}`],
						conditions: { StringLike: { 's3:prefix': reportObjects } },
					}),
				],
			});
		}
	}
}

// Start and read the CODE email-reminders executions, and read their logs and S3 files, e.g. to re-run a day and check its summary.
// Also read the CODE Zuora credentials it uses, to query CODE Zuora directly when checking its data
function getEmailRemindersCodeReadPolicies(
	region: string,
	account: string,
): [PolicyStatement, ...PolicyStatement[]] {
	const stateMachine = 'email-reminders-CODE';
	const bucket = 'support-code-email-reminders-bucket83908e77-wbpyibtmlipm';
	return [
		new PolicyStatement({
			actions: ['states:ListStateMachines'],
			resources: ['*'],
		}),
		new PolicyStatement({
			actions: [
				'states:StartExecution',
				'states:DescribeStateMachine',
				'states:ListExecutions',
				'states:DescribeExecution',
				'states:GetExecutionHistory',
				'states:ListMapRuns',
				'states:DescribeMapRun',
			],
			resources: [
				`arn:aws:states:${region}:${account}:stateMachine:${stateMachine}`,
				`arn:aws:states:${region}:${account}:execution:${stateMachine}:*`,
				// the distributed map's child executions
				`arn:aws:states:${region}:${account}:execution:${stateMachine}/*:*`,
				`arn:aws:states:${region}:${account}:express:${stateMachine}/*:*`,
				`arn:aws:states:${region}:${account}:mapRun:${stateMachine}/*`,
			],
		}),
		new PolicyStatement({
			actions: [
				'logs:DescribeLogStreams',
				'logs:GetLogEvents',
				'logs:FilterLogEvents',
				'logs:StartQuery',
				'logs:GetQueryResults',
			],
			resources: [
				`arn:aws:logs:${region}:${account}:log-group:/aws/lambda/email-reminders-*-CODE:*`,
				`arn:aws:logs:${region}:${account}:log-group:support-CODE-email-reminders-*:*`,
			],
		}),
		new PolicyStatement({
			actions: ['s3:ListBucket'],
			resources: [`arn:aws:s3:::${bucket}`],
		}),
		new AllowS3GetPolicy(bucket, ['*']),
		new PolicyStatement({
			actions: ['secretsmanager:GetSecretValue'],
			resources: [
				// Secrets Manager appends a random suffix to the ARN
				`arn:aws:secretsmanager:${region}:${account}:secret:CODE/Zuora-OAuth/SupportServiceLambdas-*`,
			],
		}),
	];
}

class AllowSqsSendPolicy extends PolicyStatement {
	constructor(scope: GuStack, queueNames: SrQueueName[]) {
		super({
			actions: ['sqs:GetQueueUrl', 'sqs:SendMessage'],
			resources: queueNames.map(
				(queueName) =>
					`arn:aws:sqs:${scope.region}:${scope.account}:${queueName}-CODE`,
			),
		});
	}
}

class AllowS3GetPolicy extends PolicyStatement {
	constructor(bucketName: string, paths: string[]) {
		super({
			actions: ['s3:GetObject'],
			resources: paths.map((path) => `arn:aws:s3:::${bucketName}/${path}`),
		});
	}
}

class AllowCodeParameterStoreReadPolicy extends PolicyStatement {
	constructor(scope: GuStack) {
		super({
			actions: [
				'ssm:GetParameters',
				'ssm:GetParameter',
				'ssm:GetParametersByPath',
			],
			resources: [
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/DEV/*`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/CODE/*`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/support/frontend/DEV`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/support/frontend/DEV/*`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/admin-console/CODE`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/admin-console/CODE/*`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/membership/support-dotcom-components/CODE`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/membership/support-dotcom-components/CODE/*`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/payment-api/app-config/dev/`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/payment-api/contributions-store-queue/test/`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/payment-api/email-config/test/`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/payment-api/gocardless-config/test/`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/payment-api/identity-config/test/`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/payment-api/ophan-config/test/`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/payment-api/paypal-config/test/`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/payment-api/recaptcha-config/test/`,
				`arn:aws:ssm:${scope.region}:${scope.account}:parameter/payment-api/stripe-config/test/`,
			],
		});
	}
}

class AllowCodeSecretsManagerReadPolicy extends PolicyStatement {
	constructor(scope: GuStack) {
		super({
			actions: ['secretsmanager:GetSecretValue'],
			resources: [
				`arn:aws:secretsmanager:${scope.region}:${scope.account}:secret:DEV/*`,
				`arn:aws:secretsmanager:${scope.region}:${scope.account}:secret:CODE/*`,
			],
		});
	}
}

class AllowDynamoTableFullAccessPolicy extends PolicyStatement {
	constructor(scope: GuStack) {
		super({
			actions: [
				'BatchGetItem',
				'GetItem',
				'Scan',
				'Query',
				'GetRecords',
				'BatchWriteItem',
				'PutItem',
				'DeleteItem',
				'UpdateItem',
			].map((a) => `dynamodb:${a}`),
			resources: [
				`arn:aws:dynamodb:${scope.region}:${scope.account}:table/*-DEV`,
				`arn:aws:dynamodb:${scope.region}:${scope.account}:table/*-DEV/index/*`,
				`arn:aws:dynamodb:${scope.region}:${scope.account}:table/*-CODE`,
				`arn:aws:dynamodb:${scope.region}:${scope.account}:table/*-CODE/index/*`,
			],
		});
	}
}

/*
manage-frontend policies
from https://github.com/guardian/manage-frontend/blob/820a3d691173a21b6fd40ad47e02930b1198b21f/cdk/lib/manage-frontend.ts#L119
*/
function getManageFrontendPolicies(region: string, account: string) {
	const fulfilmentDatesBucketPolicy = new AllowS3GetPolicy(
		'fulfilment-date-calculator-code',
		['*'],
	);

	const allowListStackResources = new PolicyStatement({
		actions: ['cloudformation:ListStackResources'],
		resources: [
			`arn:aws:cloudformation:${region}:${account}:stack/membership-CODE-*`,
			`arn:aws:cloudformation:${region}:${account}:stack/support-CODE-*`,
		],
	});
	const allowGetCodeApiKeys = new PolicyStatement({
		actions: ['apigateway:GET'],
		resources: [`arn:aws:apigateway:${region}::/apikeys/*`],
		conditions: { StringEquals: { 'aws:ResourceTag/Stage': 'CODE' } },
	});
	const allowInvokeApi = new PolicyStatement({
		actions: ['execute-api:Invoke'],
		resources: [`arn:aws:execute-api:${region}:${account}:*/CODE/*`],
	});

	return [
		fulfilmentDatesBucketPolicy,
		allowListStackResources,
		allowGetCodeApiKeys,
		allowInvokeApi,
	];
}

function getSupportFrontendPolicies(region: string, account: string) {
	const allowInvokeLambda = new PolicyStatement({
		actions: ['lambda:InvokeFunction'],
		resources: [
			`arn:aws:lambda:${region}:${account}:function:stripe-intent-CODE`,
		],
	});

	const stateMachinePolicy = new PolicyStatement({
		actions: [
			'states:StartExecution',
			'states:GetExecutionHistory',
			'states:DescribeStateMachine',
		],
		resources: [
			`arn:aws:states:${region}:${account}:stateMachine:support-workers-CODE`,
			`arn:aws:states:${region}:${account}:execution:support-workers-CODE:*`,
		],
	});

	return [allowInvokeLambda, stateMachinePolicy];
}

function getPaymentApiPolicies(region: string, account: string) {
	const eventBusPolicy = new PolicyStatement({
		actions: ['events:PutEvents'],
		resources: [
			`arn:aws:events:${region}:${account}:event-bus/acquisitions-bus-CODE`,
		],
	});

	return [eventBusPolicy];
}

function getSupportAdminConsoleBucketPolicy() {
	const supportAdminConsoleBucketPolicy = new AllowS3GetPolicy(
		'support-admin-console',
		[
			'google-auth-service-account-certificate.json', // needed to run locally
			'DEV/*',
			'CODE/*',
		],
	);
	return supportAdminConsoleBucketPolicy;
}
