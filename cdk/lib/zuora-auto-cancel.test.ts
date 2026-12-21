import { App } from 'aws-cdk-lib';
import { Capture, Match, Template } from 'aws-cdk-lib/assertions';
import { ZuoraAutoCancel } from './zuora-auto-cancel';

describe('The zuora-auto-cancel stack', () => {
	it('matches the snapshot', () => {
		const app = new App();
		const codeStack = new ZuoraAutoCancel(app, 'CODE');
		const prodStack = new ZuoraAutoCancel(app, 'PROD');

		expect(Template.fromStack(codeStack).toJSON()).toMatchSnapshot();
		expect(Template.fromStack(prodStack).toJSON()).toMatchSnapshot();
	});

	it.each(['CODE', 'PROD'] as const)(
		'requires a stage-specific API key for the %s callout route',
		(stage) => {
			const template = Template.fromStack(
				new ZuoraAutoCancel(new App(), stage),
			);
			const api = template.getResourceId('AWS::ApiGateway::RestApi', {
				Properties: { ApiKeySourceType: 'HEADER' },
			});
			const apiStage = template.getResourceId('AWS::ApiGateway::Stage', {
				Properties: { RestApiId: { Ref: api } },
			});
			const apiKey = template.getResourceId('AWS::ApiGateway::ApiKey', {
				Properties: { Enabled: true, Name: `zuora-auto-cancel-key-${stage}` },
			});
			const usagePlan = template.getResourceId('AWS::ApiGateway::UsagePlan', {
				Properties: {
					UsagePlanName: `zuora-auto-cancel-${stage}`,
					ApiStages: [{ ApiId: { Ref: api }, Stage: { Ref: apiStage } }],
				},
			});
			template.hasResourceProperties('AWS::ApiGateway::UsagePlanKey', {
				KeyId: { Ref: apiKey },
				KeyType: 'API_KEY',
				UsagePlanId: { Ref: usagePlan },
			});

			const callout = template.getResourceId('AWS::ApiGateway::Resource', {
				Properties: { PathPart: 'callout', RestApiId: { Ref: api } },
			});
			const calloutMapping = new Capture();
			const credentials = new Capture();
			template.hasResourceProperties('AWS::ApiGateway::Method', {
				ResourceId: { Ref: callout },
				HttpMethod: 'POST',
				ApiKeyRequired: true,
				Integration: {
					Credentials: credentials,
					PassthroughBehavior: 'NEVER',
					RequestTemplates: { 'application/json': calloutMapping },
				},
			});
			expect(calloutMapping.asString()).toContain('$input.body');
			expect(calloutMapping.asString()).toContain('authenticatedByApiGateway');
			expect(calloutMapping.asString()).not.toContain('$input.params');

			const legacyMapping = new Capture();
			template.hasResourceProperties('AWS::ApiGateway::Method', {
				ResourceId: { 'Fn::GetAtt': [api, 'RootResourceId'] },
				HttpMethod: 'POST',
				ApiKeyRequired: Match.absent(),
				Integration: {
					PassthroughBehavior: 'NEVER',
					RequestTemplates: { 'application/json': legacyMapping },
				},
			});
			expect(legacyMapping.asString()).toContain('querystring.get("apiToken")');
			expect(legacyMapping.asString()).not.toContain(
				'authenticatedByApiGateway',
			);
			expect(legacyMapping.asString()).not.toContain('$input.params().header');

			const queue = template.getResourceId('AWS::SQS::Queue', {
				Properties: { QueueName: `zuora-auto-cancel-queue-${stage}` },
			});
			const sourceQueueArns = new Capture();
			const deadLetterQueue = template.getResourceId('AWS::SQS::Queue', {
				Properties: {
					QueueName: `zuora-auto-cancel-dlq-${stage}`,
					RedriveAllowPolicy: {
						redrivePermission: 'byQueue',
						sourceQueueArns,
					},
				},
			});
			expect(sourceQueueArns.asArray()).toHaveLength(1);
			expect(JSON.stringify(sourceQueueArns.asArray()[0])).toContain(
				`:zuora-auto-cancel-queue-${stage}`,
			);
			const redriveRole = template.getResourceId('AWS::IAM::Role', {
				Properties: { RoleName: `zuora-auto-cancel-redrive-${stage}` },
			});
			const redriveRoleArn = { 'Fn::GetAtt': [redriveRole, 'Arn'] };
			const queueArn = { 'Fn::GetAtt': [queue, 'Arn'] };
			const deadLetterQueueArn = { 'Fn::GetAtt': [deadLetterQueue, 'Arn'] };
			template.hasResourceProperties('AWS::IAM::Policy', {
				Roles: [{ Ref: redriveRole }],
				PolicyDocument: {
					Statement: Match.exact([
						{
							Action: [
								'sqs:StartMessageMoveTask',
								'sqs:ListMessageMoveTasks',
								'sqs:CancelMessageMoveTask',
								'sqs:ReceiveMessage',
								'sqs:DeleteMessage',
								'sqs:GetQueueAttributes',
							],
							Effect: 'Allow',
							Resource: deadLetterQueueArn,
						},
						{ Action: 'sqs:SendMessage', Effect: 'Allow', Resource: queueArn },
					]),
				},
			});
			template.hasResourceProperties('AWS::SQS::QueuePolicy', {
				Queues: [{ Ref: queue }],
				PolicyDocument: {
					Statement: [
						{
							Action: 'sqs:SendMessage',
							Effect: 'Deny',
							Principal: { AWS: '*' },
							Resource: queueArn,
							Condition: {
								ArnNotEquals: {
									'aws:PrincipalArn': [credentials.asObject(), redriveRoleArn],
								},
							},
						},
						{
							Action: 'sqs:SendMessage',
							Effect: 'Deny',
							Principal: { AWS: '*' },
							Resource: queueArn,
							Condition: {
								ArnEquals: { 'aws:PrincipalArn': redriveRoleArn },
								StringNotEqualsIfExists: {
									'aws:CalledViaLast': 'sqs.amazonaws.com',
								},
							},
						},
					],
				},
			});
			template.hasResourceProperties('AWS::SQS::QueuePolicy', {
				Queues: [{ Ref: deadLetterQueue }],
				PolicyDocument: {
					Statement: [
						{
							Action: 'sqs:SendMessage',
							Effect: 'Deny',
							Principal: { AWS: '*' },
							Resource: deadLetterQueueArn,
							Condition: {
								StringNotEqualsIfExists: {
									'aws:PrincipalServiceName': 'sqs.amazonaws.com',
								},
							},
						},
						{
							Action: ['sqs:StartMessageMoveTask', 'sqs:CancelMessageMoveTask'],
							Effect: 'Deny',
							Principal: { AWS: '*' },
							Resource: deadLetterQueueArn,
							Condition: {
								ArnNotEquals: { 'aws:PrincipalArn': redriveRoleArn },
							},
						},
					],
				},
			});
		},
	);
});
