import type { GuStackProps } from '@guardian/cdk/lib/constructs/core';
import { GuStack } from '@guardian/cdk/lib/constructs/core';
import { GuStringParameter } from '@guardian/cdk/lib/constructs/core';
import { GuLambdaFunction } from '@guardian/cdk/lib/constructs/lambda';
import { type App, Duration, RemovalPolicy } from 'aws-cdk-lib';
import {
	AttributeType,
	BillingMode,
	Table,
	TableEncryption,
} from 'aws-cdk-lib/aws-dynamodb';
import {
	AccountPrincipal,
	Effect,
	PolicyDocument,
	PolicyStatement,
	Role,
} from 'aws-cdk-lib/aws-iam';
import { Architecture, LoggingFormat } from 'aws-cdk-lib/aws-lambda';
import {
	DefinitionBody,
	Errors,
	StateMachine,
} from 'aws-cdk-lib/aws-stepfunctions';
import { LambdaInvoke } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { nodeVersion } from './node-version';

export class SlotSpend extends GuStack {
	constructor(scope: App, id: string, props: GuStackProps) {
		super(scope, id, props);

		const appName = 'slot-spend';

		new Table(this, 'SlotSpendTable', {
			tableName: `${appName}-${this.stage}`,
			billingMode: BillingMode.PAY_PER_REQUEST,
			partitionKey: { name: 'channel', type: AttributeType.STRING },
			sortKey: { name: 'testName', type: AttributeType.STRING },
			encryption: TableEncryption.AWS_MANAGED,
			removalPolicy:
				this.stage === 'PROD' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
		});

		const channelTestsTable = Table.fromTableName(
			this,
			'ChannelTestsTable',
			`support-admin-console-channel-tests-${this.stage}`,
		);

		const getTestsLambda = new GuLambdaFunction(this, 'GetTestsLambda', {
			app: appName,
			functionName: `${appName}-get-tests-${this.stage}`,
			loggingFormat: LoggingFormat.TEXT,
			runtime: nodeVersion,
			handler: 'slotSpendGetTests.handler',
			fileName: `${appName}.zip`,
			architecture: Architecture.ARM_64,
		});

		channelTestsTable.grantReadData(getTestsLambda);

		const queryLambda = new GuLambdaFunction(this, 'QueryLambda', {
			app: appName,
			functionName: `${appName}-query-${this.stage}`,
			loggingFormat: LoggingFormat.TEXT,
			runtime: nodeVersion,
			handler: 'slotSpendQuery.handler',
			fileName: `${appName}.zip`,
			architecture: Architecture.ARM_64,
		});

		const updateLambda = new GuLambdaFunction(this, 'UpdateLambda', {
			app: appName,
			functionName: `${appName}-update-${this.stage}`,
			loggingFormat: LoggingFormat.TEXT,
			runtime: nodeVersion,
			handler: 'slotSpendUpdate.handler',
			fileName: `${appName}.zip`,
			architecture: Architecture.ARM_64,
		});

		const getTestsTask = new LambdaInvoke(this, 'GetTests', {
			lambdaFunction: getTestsLambda,
			outputPath: '$.Payload',
		});

		const queryLambdaTask = new LambdaInvoke(this, 'QuerySpend', {
			lambdaFunction: queryLambda,
			outputPath: '$.Payload',
		});

		const updateLambdaTask = new LambdaInvoke(this, 'UpdateSpend', {
			lambdaFunction: updateLambda,
		});

		const stateMachine = new StateMachine(
			this,
			`SlotSpendStateMachine${this.stage}`,
			{
				definitionBody: DefinitionBody.fromChainable(
					getTestsTask
						.next(
							queryLambdaTask.addRetry({
								errors: [Errors.ALL],
								interval: Duration.minutes(2),
								maxAttempts: 5,
								backoffRate: 2,
							}),
						)
						.next(updateLambdaTask),
				),
			},
		);

		// Give ophan aws account permission to trigger the state machine (for airflow)
		const ophanAccountId = new GuStringParameter(this, 'OphanAccountId', {
			description: 'ID of the ophan aws account',
		});

		const invokeStateMachinePolicy = new PolicyDocument({
			statements: [
				new PolicyStatement({
					effect: Effect.ALLOW,
					actions: ['states:StartExecution'],
					resources: [stateMachine.stateMachineArn],
				}),
				new PolicyStatement({
					effect: Effect.ALLOW,
					actions: ['states:DescribeExecution'],
					resources: [
						`arn:aws:states:eu-west-1:${this.account}:execution:${stateMachine.stateMachineName}:*`,
					],
				}),
			],
		});

		new Role(this, 'airflow-role', {
			roleName: `${appName}-ophan-role-${this.stage}`,
			assumedBy: new AccountPrincipal(ophanAccountId.valueAsString),
			inlinePolicies: {
				invokeStateMachinePolicy,
			},
		});
	}
}
