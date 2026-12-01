import dayjs from 'dayjs';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { doQuery } from '@modules/zuora/query';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { PermanentError } from '../../../src/refund/permanentError';
import { getSubscriptionInvoiceItems } from '../../../src/refund/zuora/subscriptionInvoiceItems';

jest.mock('@modules/zuora/query', () => ({
	...jest.requireActual<object>('@modules/zuora/query'),
	doQuery: jest.fn(),
}));

const zuoraClient = {} as ZuoraClient;
const subscriptionNumber = subscriptionNumberSchema.parse('A-S00123456');
const today = dayjs('2026-12-01');

const record = (ChargeAmount: number, TaxAmount: number) => ({
	Id: 'item-1',
	InvoiceId: 'invoice-1',
	ChargeDate: '2026-11-01T00:00:00.000Z',
	ChargeAmount,
	TaxAmount,
});

describe('getSubscriptionInvoiceItems', () => {
	beforeEach(() => {
		jest.resetAllMocks();
	});

	it('only queries the last 13 months of items', async () => {
		jest.mocked(doQuery).mockResolvedValue({ done: true, records: [] });

		await getSubscriptionInvoiceItems(zuoraClient, subscriptionNumber, today);

		expect(jest.mocked(doQuery).mock.calls[0]?.[1]).toBe(
			"select Id, InvoiceId, ChargeDate, ChargeAmount, TaxAmount from InvoiceItem where SubscriptionNumber = 'A-S00123456' and ChargeDate >= '2025-11-01T00:00:00'",
		);
	});

	it('returns the amounts in pence', async () => {
		jest
			.mocked(doQuery)
			.mockResolvedValue({ done: true, records: [record(10.99, 2.2)] });

		expect(
			await getSubscriptionInvoiceItems(zuoraClient, subscriptionNumber, today),
		).toEqual([{ ...record(1099, 220) }]);
	});

	it('fails permanently if there are more items than one page', async () => {
		jest
			.mocked(doQuery)
			.mockResolvedValue({ done: false, records: [record(10, 2)] });

		await expect(
			getSubscriptionInvoiceItems(zuoraClient, subscriptionNumber, today),
		).rejects.toThrow(
			new PermanentError('Too many invoice items for subscription A-S00123456'),
		);
	});

	it('fails permanently on a fraction of a penny', async () => {
		jest
			.mocked(doQuery)
			.mockResolvedValue({ done: true, records: [record(0.001, 0)] });

		await expect(
			getSubscriptionInvoiceItems(zuoraClient, subscriptionNumber, today),
		).rejects.toThrow(
			new PermanentError('0.001 is not a whole number of pence'),
		);
	});
});
