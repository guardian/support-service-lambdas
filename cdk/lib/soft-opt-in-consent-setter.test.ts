import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { SoftOptInConsentSetter } from './soft-opt-in-consent-setter';

describe('The SoftOptInConsentSetter stack', () => {
	function templateFor(stage: string) {
		const app = new App();
		return Template.fromStack(
			new SoftOptInConsentSetter(app, 'SoftOptInConsentSetter', {
				mobileAccountIdSSMParam: 'mobileAccountId',
				schedule: 'rate(365 days)',
				acquisitionsEventBusArn:
					'arn:aws:events:eu-west-1:865473395570:event-bus/acquisitions-bus-CODE',
				stack: 'membership',
				stage,
			}),
		);
	}

	it('matches the snapshot', () => {
		expect(templateFor('TEST').toJSON()).toMatchSnapshot();
	});

	function credentialsPolicy(secretNames: string[]) {
		return {
			PolicyDocument: {
				Statement: Match.arrayWith([
					Match.objectLike({
						Action: Match.arrayWith(['secretsmanager:GetSecretValue']),
						Resource: Match.arrayWith(
							secretNames.map((name) => ({
								'Fn::Join': [
									'',
									[
										'arn:aws:secretsmanager:eu-west-1:',
										{ Ref: 'AWS::AccountId' },
										`:secret:${name}`,
									],
								],
							})),
						),
					}),
				]),
			},
		};
	}

	it('lets both CODE Lambdas access their Salesforce credentials during the rollout', () => {
		const dedicatedSecret =
			'CODE/Salesforce/ConnectedApp/SoftOptInConsentSetter-??????';
		templateFor('CODE').resourcePropertiesCountIs(
			'AWS::IAM::Policy',
			credentialsPolicy([
				'CODE/Salesforce/ConnectedApp/AwsConnectorSandbox-jaCgRl',
				'CODE/Salesforce/User/SoftOptInConsentSetterAPIUser-KjHQBG',
				dedicatedSecret,
			]),
			2,
		);
		templateFor('PROD').resourcePropertiesCountIs(
			'AWS::IAM::Policy',
			credentialsPolicy([dedicatedSecret]),
			0,
		);
	});
});
