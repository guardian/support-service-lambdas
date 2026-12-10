import { sendEmail } from '@modules/email/email';
import { stageFromEnvironment } from '@modules/stage';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { handler } from '../../../src/refund/handlers/sendPaymentFailedEmail';
import { getPaymentFailedEmailData } from '../../../src/refund/zuora/paymentFailedEmailData';

jest.mock('@modules/email/email', () => ({
	...jest.requireActual<object>('@modules/email/email'),
	sendEmail: jest.fn(),
}));
jest.mock('@modules/stage');
jest.mock('@modules/zuora/zuoraClient', () => ({
	ZuoraClient: { create: jest.fn() },
}));
const createZuoraClient = jest.mocked(
	// eslint-disable-next-line @typescript-eslint/unbound-method -- static factory
	ZuoraClient.create,
);
jest.mock('../../../src/refund/zuora/paymentFailedEmailData');

const zuoraClient = {} as ZuoraClient;
const event = {
	subscriptionNumber: 'A-S00123456',
	accountNumber: 'A00123456',
	invoiceIdsToBalance: ['newest', 'oldest'],
};
const emailData = {
	subscriptionNumber: 'A-S00123456',
	sfContactId: 'sf-contact-1',
	emailAddress: 'test.user@thegulocal.com',
	firstName: 'Test',
	lastName: 'User',
	product: 'Supporter Plus',
};

describe('sendPaymentFailedEmail handler', () => {
	beforeEach(() => {
		jest.resetAllMocks();
		jest.mocked(stageFromEnvironment).mockReturnValue('CODE');
		createZuoraClient.mockResolvedValue(zuoraClient);
		jest.mocked(getPaymentFailedEmailData).mockResolvedValue(emailData);
	});

	it('uses the newest unpaid invoice even when the merged legacy state contains old email fields', async () => {
		await handler({ ...event, invoiceId: 'stale', paymentId: null });

		expect(getPaymentFailedEmailData).toHaveBeenCalledWith(zuoraClient, {
			subscriptionNumber: 'A-S00123456',
			accountNumber: 'A00123456',
			unpaidInvoiceId: 'newest',
		});
		expect(sendEmail).toHaveBeenCalledWith(
			'CODE',
			expect.objectContaining({
				DataExtensionName: 'cancelled-payment-email',
				SfContactId: 'sf-contact-1',
			}),
			expect.any(Function),
		);
	});

	it('fails if the email can’t be queued, so the step is retried', async () => {
		jest.mocked(sendEmail).mockRejectedValue(new Error('SQS unavailable'));

		await expect(handler(event)).rejects.toThrow('SQS unavailable');
	});
});
