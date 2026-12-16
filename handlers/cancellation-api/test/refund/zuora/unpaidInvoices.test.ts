import dayjs from 'dayjs';
import { doQueryWithPageLimit } from '@modules/zuora/query';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import {
	getPostedInvoiceBalances,
	getUnpaidInvoiceIds,
} from '../../../src/refund/zuora/unpaidInvoices';

jest.mock('@modules/zuora/query', () => ({
	...jest.requireActual<object>('@modules/zuora/query'),
	doQueryWithPageLimit: jest.fn(),
}));

const zuoraClient = {} as ZuoraClient;

it('rejects oversized posted invoice lookups before querying Zuora', async () => {
	const invoiceIds = Array.from({ length: 101 }, (_, i) => `invoice-${i}`);
	await expect(
		getPostedInvoiceBalances(zuoraClient, invoiceIds),
	).rejects.toThrow('Too many invoice IDs');
	expect(doQueryWithPageLimit).not.toHaveBeenCalled();
});

describe('getUnpaidInvoiceIds', () => {
	beforeEach(() => {
		jest.resetAllMocks();
	});

	it('returns only the invoices with a positive balance', async () => {
		jest.mocked(doQueryWithPageLimit).mockResolvedValue([
			{
				Id: 'unpaid',
				Amount: 12,
				Balance: 12,
				InvoiceDate: dayjs('2026-12-01'),
			},
			{ Id: 'paid', Amount: 12, Balance: 0, InvoiceDate: dayjs('2026-12-01') },
			{
				Id: 'overpaid',
				Amount: 12,
				Balance: -1,
				InvoiceDate: dayjs('2026-12-01'),
			},
		]);

		await expect(
			getUnpaidInvoiceIds(zuoraClient, ['unpaid', 'paid', 'overpaid']),
		).resolves.toEqual(['unpaid']);
		expect(doQueryWithPageLimit).toHaveBeenCalledWith(
			zuoraClient,
			"select Id, Amount, Balance, InvoiceDate from Invoice where Id = 'unpaid' and Status = 'Posted' or Id = 'paid' and Status = 'Posted' or Id = 'overpaid' and Status = 'Posted'",
			expect.anything(),
			1,
		);
	});

	it('does not query Zuora when there are no invoices', async () => {
		await expect(getUnpaidInvoiceIds(zuoraClient, [])).resolves.toEqual([]);
		expect(doQueryWithPageLimit).not.toHaveBeenCalled();
	});
});
