import type { PaymentFailedEmailData } from '../../src/refund/paymentFailedEmail';
import { buildPaymentFailedEmail } from '../../src/refund/paymentFailedEmail';

const emailData: PaymentFailedEmailData = {
	subscriptionNumber: 'A-S00123456',
	sfContactId: 'sf-contact-1',
	emailAddress: 'test.user@thegulocal.com',
	firstName: 'Test',
	lastName: 'User',
	product: 'Supporter Plus',
};

describe('buildPaymentFailedEmail', () => {
	it('sends only the product, name and subscriber ID as trigger properties', () => {
		expect(buildPaymentFailedEmail(emailData)).toEqual({
			To: {
				Address: 'test.user@thegulocal.com',
				ContactAttributes: {
					SubscriberAttributes: {
						subscriber_id: 'A-S00123456',
						product: 'Supporter Plus',
						first_name: 'Test',
						last_name: 'User',
					},
				},
			},
			DataExtensionName: 'cancelled-payment-email',
			SfContactId: 'sf-contact-1',
		});
	});
});
