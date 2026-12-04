import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { doQueryWithPageLimit } from '@modules/zuora/query';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { PermanentError } from '../../../src/refund/permanentError';
import { getPaymentFailedEmailData } from '../../../src/refund/zuora/paymentFailedEmailData';

jest.mock('@modules/zuora/query', () => ({
	...jest.requireActual<object>('@modules/zuora/query'),
	doQueryWithPageLimit: jest.fn(),
}));

const zuoraClient = {} as ZuoraClient;
const input = {
	subscriptionNumber: subscriptionNumberSchema.parse('A-S00123456'),
	accountNumber: 'A00123456',
	unpaidInvoiceId: 'invoice-1',
	failedPaymentId: 'payment-1',
};

const mockAccountAndContact = (
	sfContactId__c: string | null,
	WorkEmail: string | null,
) =>
	jest
		.mocked(doQueryWithPageLimit)
		.mockResolvedValueOnce([{ sfContactId__c, BillToId: 'contact-1' }])
		.mockResolvedValueOnce([
			{ WorkEmail, FirstName: 'Test', LastName: 'User' },
		]);

describe('getPaymentFailedEmailData', () => {
	beforeEach(() => {
		jest.resetAllMocks();
	});

	it('fails permanently if the account has no email address', async () => {
		mockAccountAndContact('sf-contact-1', null);

		const result = getPaymentFailedEmailData(zuoraClient, input);

		await expect(result).rejects.toBeInstanceOf(PermanentError);
		await expect(result).rejects.toThrow('The account has no email address');
	});

	it('fails permanently if the account has no Salesforce contact', async () => {
		mockAccountAndContact(null, 'test.user@thegulocal.com');

		const result = getPaymentFailedEmailData(zuoraClient, input);

		await expect(result).rejects.toBeInstanceOf(PermanentError);
		await expect(result).rejects.toThrow(
			'The account has no Salesforce contact',
		);
	});
});
