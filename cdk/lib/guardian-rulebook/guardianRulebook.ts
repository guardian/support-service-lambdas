import { GuS3Bucket } from '@guardian/cdk/lib/constructs/s3';
import type { App } from 'aws-cdk-lib';
import { CfnOutput, Duration } from 'aws-cdk-lib';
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
import { BucketEncryption } from 'aws-cdk-lib/aws-s3';
import {
	queryCostAlarmThresholdUsd,
	queryCostMetricName,
	reportApp,
	reportBucketName,
	reportPrefixForStage,
	reportStack,
	reportStage,
} from '../../../handlers/guardian-rulebook/src/reportConfig';
import { SrLambdaAlarm } from '../cdk/SrLambdaAlarm';
import { SrScheduledLambda } from '../cdk/SrScheduledLambda';
import type { SrStageNames } from '../cdk/SrStack';
import { SrStack } from '../cdk/SrStack';

export class GuardianRulebook extends SrStack {
	constructor(scope: App, stage: SrStageNames) {
		super(scope, { app: reportApp, stack: reportStack, stage });

		const writer = new Role(this, 'ReportWriter', {
			roleName: `${reportApp}-writer-${this.stage.toLowerCase()}`,
			assumedBy: new ServicePrincipal('lambda.amazonaws.com'),
			managedPolicies: [
				ManagedPolicy.fromAwsManagedPolicyName(
					'service-role/AWSLambdaBasicExecutionRole',
				),
			],
		});
		const lambda = new SrScheduledLambda(this, 'Lambda', {
			rules: [
				{
					schedule: Schedule.rate(Duration.days(1)),
					description: 'Validate Guardian rulebook rules against source data',
				},
			],
			lambdaOverrides: {
				role: writer,
				timeout: Duration.minutes(10),
				retryAttempts: 0,
			},
			monitoring: {
				errorImpact: 'The Guardian Rulebook report may be stale.',
			},
		});

		if (stage === reportStage) {
			const reportPrefix = reportPrefixForStage(stage);
			const bucket = new GuS3Bucket(this, 'Reports', {
				app: reportApp,
				bucketName: reportBucketName,
				encryption: BucketEncryption.S3_MANAGED,
				enforceSSL: true,
				lifecycleRules: [
					{ prefix: `${reportPrefix}/history/`, expiration: Duration.days(90) },
				],
			});
			writer.addToPolicy(
				new PolicyStatement({
					actions: ['s3:PutObject'],
					resources: [bucket.arnForObjects(`${reportPrefix}/*`)],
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
			writer.addToPolicy(
				new PolicyStatement({
					actions: ['cloudwatch:PutMetricData'],
					resources: ['*'],
					conditions: { StringEquals: { 'cloudwatch:namespace': reportApp } },
				}),
			);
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
		}

		new CfnOutput(this, 'ReportBucketName', { value: reportBucketName });
	}
}
