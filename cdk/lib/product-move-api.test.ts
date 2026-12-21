import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { CfnInclude } from 'aws-cdk-lib/cloudformation-include';

describe('Product Move API IAM', () => {
	it('grants the Zuora OAuth secret only to the API and refund Lambda roles', () => {
		const stack = new Stack(new App(), 'ProductMoveApi');
		new CfnInclude(stack, 'Template', {
			templateFile: `${__dirname}/../../handlers/product-move-api/cfn.yaml`,
		});

		const roles = Template.fromStack(stack).findResources('AWS::IAM::Role');
		const rolesWithZuoraOAuthAccess = Object.entries(roles)
			.filter(([, role]) =>
				JSON.stringify(role).includes('/Zuora-OAuth/SupportServiceLambdas-'),
			)
			.map(([logicalId]) => logicalId)
			.sort();

		expect(rolesWithZuoraOAuthAccess).toEqual([
			'ProductMoveApiLambdaRole',
			'RefundLambdaRole',
		]);
	});
});
