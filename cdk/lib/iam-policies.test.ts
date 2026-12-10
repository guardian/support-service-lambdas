import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { IamPolicies } from './iam-policies';

describe('The IamPolicies stack', () => {
	it('matches the snapshot', () => {
		const app = new App();
		const codeStack = new IamPolicies(app, `CODE`);
		const prodStack = new IamPolicies(app, `PROD`);
		expect(Template.fromStack(codeStack).toJSON()).toMatchSnapshot();
		expect(Template.fromStack(prodStack).toJSON()).toMatchSnapshot();
	});

	it.each(['CODE', 'PROD'] as const)(
		'requires a CODE resource tag to read API keys from the %s IAM stack',
		(stage) => {
			const template = Template.fromStack(new IamPolicies(new App(), stage));
			template.hasResourceProperties('AWS::IAM::ManagedPolicy', {
				Path: Match.stringLikeRegexp('/membership-local-dev/$'),
				PolicyDocument: {
					Statement: Match.arrayWith([
						{
							Action: 'apigateway:GET',
							Effect: 'Allow',
							Resource: {
								'Fn::Join': [
									'',
									[
										'arn:aws:apigateway:',
										{ Ref: 'AWS::Region' },
										'::/apikeys/*',
									],
								],
							},
							Condition: Match.exact({
								StringEquals: { 'aws:ResourceTag/Stage': 'CODE' },
							}),
						},
					]),
				},
			});
		},
	);

});
