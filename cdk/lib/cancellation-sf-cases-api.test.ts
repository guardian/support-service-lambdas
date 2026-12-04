import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { CancellationSfCasesApi } from './cancellation-sf-cases-api';

describe('The CancellationSfCasesApi stack', () => {
	it('matches the snapshot', () => {
		const app = new App();
		const stack = new CancellationSfCasesApi(
			app,
			'cancellation-sf-cases-api-CODE',
			{
				stack: 'membership',
				stage: 'CODE',
			},
		);
		expect(Template.fromStack(stack).toJSON()).toMatchSnapshot();
	});
});
