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

	it('reads the unpaid invoice without querying payment details when there is no payment ID', async () => {
		const invoiceItems = [
			{
				ProductName: 'Supporter Plus',
				ChargeAmount: 12,
				ServiceStartDate: '2026-11-01',
				ServiceEndDate: '2026-11-30',
			},
		];
		const query = mockAccountAndContact(
			'sf-contact-1',
			'test.user@thegulocal.com',
		);
		query.mockResolvedValueOnce(invoiceItems);

		await expect(
			getPaymentFailedEmailData(zuoraClient, {
				...input,
				failedPaymentId: undefined,
			}),
		).resolves.toMatchObject({ invoiceItems, paymentMethod: undefined });
		expect(query).toHaveBeenCalledTimes(3);
		expect(query).toHaveBeenLastCalledWith(
			zuoraClient,
			expect.stringContaining('from InvoiceItem'),
			expect.anything(),
			1,
		);
	});
});
