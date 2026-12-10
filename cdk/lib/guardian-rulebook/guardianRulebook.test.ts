import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { GuardianRulebook } from './guardianRulebook';

it('keeps the daily PROD schedule disabled until the rollout is approved', () => {
	const template = Template.fromStack(new GuardianRulebook(new App()));
	const lambda = template.getResourceId('AWS::Lambda::Function', {
		Properties: { FunctionName: 'guardian-rulebook-PROD' },
	});
	template.hasResourceProperties('AWS::Events::Rule', {
		ScheduleExpression: 'rate(1 day)',
		State: 'DISABLED',
		Targets: Match.arrayWith([
			Match.objectLike({ Arn: { 'Fn::GetAtt': [lambda, 'Arn'] } }),
		]),
	});
});

it('keeps the report bucket private and denies object writes by roles other than the Lambda writer', () => {
	const template = Template.fromStack(new GuardianRulebook(new App()));
	const bucket = template.getResourceId('AWS::S3::Bucket', {
		Properties: {
			BucketName: 'gu-guardian-rulebook',
			PublicAccessBlockConfiguration: {
				BlockPublicAcls: true,
				BlockPublicPolicy: true,
				IgnorePublicAcls: true,
				RestrictPublicBuckets: true,
			},
		},
	});
	const writer = template.getResourceId('AWS::IAM::Role', {
		Properties: { RoleName: 'guardian-rulebook-writer-prod' },
	});

	template.hasResourceProperties('AWS::S3::BucketPolicy', {
		PolicyDocument: {
			Statement: Match.arrayWith([
				Match.objectLike({
					Action: Match.arrayWith(['s3:PutObject*', 's3:DeleteObject*']),
					Effect: 'Deny',
					Principal: { AWS: '*' },
					Resource: {
						'Fn::Join': ['', [{ 'Fn::GetAtt': [bucket, 'Arn'] }, '/*']],
					},
					Condition: {
						ArnNotEquals: {
							'aws:PrincipalArn': { 'Fn::GetAtt': [writer, 'Arn'] },
						},
					},
				}),
			]),
		},
	});
});

it('alarms when any one invocation exceeds $1, and only permits metrics in its own namespace', () => {
	const template = Template.fromStack(new GuardianRulebook(new App()));
	template.hasResourceProperties('AWS::CloudWatch::Alarm', {
		Namespace: 'guardian-rulebook',
		MetricName: 'EstimatedQueryCostUsd',
		Statistic: 'Maximum',
		Threshold: 1,
		ComparisonOperator: 'GreaterThanThreshold',
		TreatMissingData: 'notBreaching',
		AlarmActions: [Match.anyValue()],
	});
	template.hasResourceProperties('AWS::IAM::Policy', {
		PolicyDocument: {
			Statement: Match.arrayWith([
				{
					Action: 'cloudwatch:PutMetricData',
					Condition: {
						StringEquals: { 'cloudwatch:namespace': 'guardian-rulebook' },
					},
					Effect: 'Allow',
					Resource: '*',
				},
			]),
		},
	});
});
