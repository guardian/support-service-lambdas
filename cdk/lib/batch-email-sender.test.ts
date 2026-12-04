import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { BatchEmailSender } from './batch-email-sender';
import {
	membershipApisDomain,
	membershipCertificateId,
	membershipHostedZoneId,
} from './constants';

describe('The BatchEmailSender stack', () => {
	it('matches the snapshot', () => {
		const app = new App();
		const stack = new BatchEmailSender(app, 'batch-email-sender-CODE', {
			stack: 'membership',
			stage: 'CODE',
			domainName: `batch-email-sender-code.${membershipApisDomain}`,
			hostedZoneId: membershipHostedZoneId,
			certificateId: membershipCertificateId,
		});
		expect(Template.fromStack(stack).toJSON()).toMatchSnapshot();
	});
});
