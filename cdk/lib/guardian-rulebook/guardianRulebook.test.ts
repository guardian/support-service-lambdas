import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { GuardianRulebook } from './guardianRulebook';

it.each(['CODE', 'PROD'] as const)('matches the %s stack snapshot', (stage) => {
	const stack = new GuardianRulebook(new App(), stage);
	expect(Template.fromStack(stack).toJSON()).toMatchSnapshot();
});
