import dayjs from 'dayjs';
import {
	creditInvoice,
	getInvoice,
	getInvoiceItems,
} from '@modules/zuora/invoice';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { PermanentError } from '../../../src/refund/permanentError';
import { zeroInvoices } from '../../../src/refund/zuora/zeroInvoices';

jest.mock('@modules/zuora/invoice');

const zuoraClient = {} as ZuoraClient;
const adjustmentDate = dayjs('2026-11-17');
const input = (...invoiceIds: string[]) => ({
	zuoraClient,
	invoiceIds,
	adjustmentDate,
	comment: 'refund-key',
});

type MockInvoice = {
	balance: number;
	itemAvailable: number;
	taxAvailable: number;
};

const mockInvoices = (invoices: Record<string, MockInvoice>) => {
	jest.mocked(getInvoice).mockImplementation((_, invoiceId) =>
		Promise.resolve({
			id: invoiceId,
			amount: 12,
			amountWithoutTax: 10,
			balance: invoices[invoiceId]!.balance,
			accountId: 'account-1',
		}),
	);
	jest.mocked(getInvoiceItems).mockImplementation((_, invoiceId) =>
		Promise.resolve({
			invoiceItems: [
				{
					id: `${invoiceId}-item`,
					productRatePlanChargeId: 'charge-1',
					availableToCreditAmount: invoices[invoiceId]!.itemAvailable,
					taxationItems: {
						data: [
							{
								id: `${invoiceId}-tax`,
								availableToCreditAmount: invoices[invoiceId]!.taxAvailable,
							},
						],
					},
				},
			],
		}),
	);
};

const credit = (sourceId: string, amount: number, sourceType: string) => [
	adjustmentDate,
	zuoraClient,
	sourceId.split('-')[0],
	sourceId,
	amount,
	'Credit',
	sourceType,
	'refund-key',
];

describe('zeroInvoices', () => {
	beforeEach(() => {
		jest.resetAllMocks();
	});

	it('credits each item and tax line by its available amount', async () => {
		mockInvoices({
			paid: { balance: 12, itemAvailable: 10, taxAvailable: 2 },
		});

		await zeroInvoices(input('paid'));

		expect(jest.mocked(creditInvoice).mock.calls).toEqual([
			credit('paid-item', 10, 'InvoiceDetail'),
			credit('paid-tax', 2, 'Tax'),
		]);
	});

	it('finishes an interrupted run without repeating its adjustments', async () => {
		mockInvoices({
			paid: { balance: 12, itemAvailable: 10, taxAvailable: 2 },
		});
		jest
			.mocked(creditInvoice)
			.mockResolvedValueOnce({ Success: true } as never)
			.mockRejectedValueOnce(new Error('Zuora unavailable'));

		await expect(zeroInvoices(input('paid'))).rejects.toThrow(
			'Zuora unavailable',
		);

		mockInvoices({
			paid: { balance: 2, itemAvailable: 0, taxAvailable: 2 },
		});
		jest.mocked(creditInvoice).mockClear();

		await zeroInvoices(input('paid'));

		expect(jest.mocked(creditInvoice).mock.calls).toEqual([
			credit('paid-tax', 2, 'Tax'),
		]);
	});

	it('leaves an invoice alone when it has nothing left to credit', async () => {
		mockInvoices({
			paid: { balance: 0, itemAvailable: 0, taxAvailable: 0 },
		});

		await zeroInvoices(input('paid'));

		expect(creditInvoice).not.toHaveBeenCalled();
	});

	it('fails permanently when something other than adjustments zeroed the balance', async () => {
		mockInvoices({
			negative: { balance: 0, itemAvailable: -10, taxAvailable: -2 },
		});

		await expect(zeroInvoices(input('negative'))).rejects.toBeInstanceOf(
			PermanentError,
		);
		expect(creditInvoice).not.toHaveBeenCalled();
	});

	it('adjusts no invoice when a later one has a balance its items do not account for', async () => {
		mockInvoices({
			paid: { balance: 12, itemAvailable: 10, taxAvailable: 2 },
			negative: { balance: -5, itemAvailable: -10, taxAvailable: -2 },
		});

		await expect(
			zeroInvoices(input('paid', 'negative')),
		).rejects.toBeInstanceOf(PermanentError);
		expect(creditInvoice).not.toHaveBeenCalled();
	});
});
