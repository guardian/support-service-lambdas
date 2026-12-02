import { doQuery } from '@modules/zuora/query';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { PermanentError } from '../../../src/refund/permanentError';
import { getUnpaidInvoiceIds } from '../../../src/refund/zuora/unpaidInvoices';

jest.mock('@modules/zuora/query', () => ({
	...jest.requireActual<object>('@modules/zuora/query'),
	doQuery: jest.fn(),
}));

const zuoraClient = {} as ZuoraClient;

describe('getUnpaidInvoiceIds', () => {
	beforeEach(() => {
		jest.resetAllMocks();
	});

	it('returns only the invoices with a positive balance', async () => {
		jest.mocked(doQuery).mockResolvedValue({
			done: true,
			records: [
				{ Id: 'unpaid', Balance: 12 },
				{ Id: 'paid', Balance: 0 },
				{ Id: 'overpaid', Balance: -1 },
			],
		});

		await expect(
			getUnpaidInvoiceIds(zuoraClient, ['unpaid', 'paid', 'overpaid']),
		).resolves.toEqual(['unpaid']);
		expect(doQuery).toHaveBeenCalledWith(
			zuoraClient,
			"select Id, Balance from Invoice where Id = 'unpaid' or Id = 'paid' or Id = 'overpaid'",
			expect.anything(),
		);
	});

	it('does not query Zuora when there are no invoices', async () => {
		await expect(getUnpaidInvoiceIds(zuoraClient, [])).resolves.toEqual([]);
		expect(doQuery).not.toHaveBeenCalled();
	});

	it('fails permanently if the results are incomplete', async () => {
		jest.mocked(doQuery).mockResolvedValue({ done: false, records: [] });

		await expect(
			getUnpaidInvoiceIds(zuoraClient, ['invoice-1']),
		).rejects.toBeInstanceOf(PermanentError);
	});
});
