import type { App } from 'aws-cdk-lib';
import { CfnOutput, Duration, RemovalPolicy } from 'aws-cdk-lib';
import {
	ComparisonOperator,
	Metric,
	TreatMissingData,
} from 'aws-cdk-lib/aws-cloudwatch';
import { Schedule } from 'aws-cdk-lib/aws-events';
import {
	AnyPrincipal,
	Effect,
	ManagedPolicy,
	PolicyStatement,
	Role,
	ServicePrincipal,
} from 'aws-cdk-lib/aws-iam';
import {
	BlockPublicAccess,
	Bucket,
	BucketEncryption,
} from 'aws-cdk-lib/aws-s3';
import {
	queryCostAlarmThresholdUsd,
	queryCostMetricName,
	reportApp,
	reportBucketName,
	reportPrefix,
	reportStack,
	reportStage,
} from '../../../handlers/guardian-rulebook/src/reportConfig';
import { SrLambdaAlarm } from '../cdk/SrLambdaAlarm';
import { SrScheduledLambda } from '../cdk/SrScheduledLambda';
import { SrStack } from '../cdk/SrStack';

export class GuardianRulebook extends SrStack {
	constructor(scope: App) {
		super(scope, { app: reportApp, stack: reportStack, stage: reportStage });

		const bucket = new Bucket(this, 'Reports', {
			bucketName: reportBucketName,
			blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
			encryption: BucketEncryption.S3_MANAGED,
			enforceSSL: true,
			removalPolicy: RemovalPolicy.RETAIN,
			lifecycleRules: [
				{ prefix: `${reportPrefix}/history/`, expiration: Duration.days(90) },
			],
		});

		const writer = new Role(this, 'ReportWriter', {
			roleName: `${reportApp}-writer-${this.stage.toLowerCase()}`,
			assumedBy: new ServicePrincipal('lambda.amazonaws.com'),
			managedPolicies: [
				ManagedPolicy.fromAwsManagedPolicyName(
					'service-role/AWSLambdaBasicExecutionRole',
				),
			],
		});
		writer.addToPolicy(
			new PolicyStatement({
				actions: ['s3:PutObject'],
				resources: [bucket.arnForObjects(`${reportPrefix}/*`)],
			}),
		);
		writer.addToPolicy(
			new PolicyStatement({
				actions: ['cloudwatch:PutMetricData'],
				resources: ['*'],
				conditions: { StringEquals: { 'cloudwatch:namespace': reportApp } },
			}),
		);
		bucket.addToResourcePolicy(
			new PolicyStatement({
				effect: Effect.DENY,
				principals: [new AnyPrincipal()],
				actions: [
					's3:PutObject*',
					's3:DeleteObject*',
					's3:RestoreObject',
					's3:ReplicateObject',
					's3:ReplicateDelete',
					's3:ReplicateTags',
				],
				resources: [bucket.arnForObjects('*')],
				conditions: { ArnNotEquals: { 'aws:PrincipalArn': writer.roleArn } },
			}),
		);

		const lambda = new SrScheduledLambda(this, 'Lambda', {
			rules: [
				{
					schedule: Schedule.rate(Duration.days(1)),
					description: 'Validate Guardian rulebook rules against source data',
					enabled: false,
				},
			],
			lambdaOverrides: { role: writer, timeout: Duration.minutes(3) },
			monitoring: {
				errorImpact: 'The Guardian Rulebook report may be stale.',
			},
		});

		new SrLambdaAlarm(this, 'HighQueryCost', {
			app: reportApp,
			alarmName: `${lambda.functionName} estimated BigQuery cost exceeded $1`,
			alarmDescription:
				'A Guardian Rulebook run exceeded the estimated BigQuery compute cost threshold. This is not the actual billed amount.',
			lambdaFunctionNames: lambda.functionName,
			metric: new Metric({
				namespace: reportApp,
				metricName: queryCostMetricName,
				statistic: 'Maximum',
				period: Duration.minutes(1),
			}),
			comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
			evaluationPeriods: 1,
			threshold: queryCostAlarmThresholdUsd,
			treatMissingData: TreatMissingData.NOT_BREACHING,
		});

		new CfnOutput(this, 'ReportBucketName', { value: bucket.bucketName });
	}
}
