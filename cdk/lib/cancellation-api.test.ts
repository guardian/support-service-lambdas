import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { CancellationApi } from './cancellation-api';

describe('The Cancellation api stack', () => {
	it('matches the snapshot', () => {
		const app = new App();
		const codeStack = new CancellationApi(app, 'CODE');
		const prodStack = new CancellationApi(app, 'PROD');

		expect(Template.fromStack(codeStack).toJSON()).toMatchSnapshot();
		expect(Template.fromStack(prodStack).toJSON()).toMatchSnapshot();
	});

	it.each(['CODE', 'PROD'] as const)(
		'keeps operations protected and the explorer and OpenAPI public in %s',
		(stage) => {
			const template = Template.fromStack(
				new CancellationApi(new App(), stage),
			);
			template.hasResourceProperties('AWS::ApiGateway::Resource', {
				PathPart: 'explorer',
			});
			template.hasResourceProperties('AWS::ApiGateway::Method', {
				HttpMethod: 'ANY',
				ApiKeyRequired: true,
			});
			expect(
				Object.keys(
					template.findResources('AWS::ApiGateway::Method', {
						Properties: { HttpMethod: 'GET', ApiKeyRequired: false },
					}),
				),
			).toHaveLength(4);
			template.hasResourceProperties('AWS::IAM::Policy', {
				PolicyDocument: {
					Statement: Match.arrayWith([
						Match.objectLike({
							Action: ['sqs:GetQueueUrl', 'sqs:SendMessage'],
						}),
					]),
				},
			});
			template.hasResourceProperties('AWS::IAM::Policy', {
				PolicyDocument: {
					Statement: Match.arrayWith([
						Match.objectLike({
							Action: 'events:PutEvents',
							Resource: {
								'Fn::ImportValue': `cancellations-bus-${stage}-arn`,
							},
						}),
					]),
				},
			});
		},
	);
});
