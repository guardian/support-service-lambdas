import dayjs from 'dayjs';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { doQueryWithPageLimit } from '@modules/zuora/query';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { PermanentError } from '../../../src/refund/permanentError';
import { getSubscriptionInvoiceItems } from '../../../src/refund/zuora/subscriptionInvoiceItems';

jest.mock('@modules/zuora/query', () => ({
	...jest.requireActual<object>('@modules/zuora/query'),
	doQueryWithPageLimit: jest.fn(),
}));

const zuoraClient = {} as ZuoraClient;
const subscriptionNumber = subscriptionNumberSchema.parse('A-S00123456');
const today = dayjs('2026-12-01');

const record = (ChargeAmount: number, TaxAmount: number) => ({
	Id: 'item-1',
	InvoiceId: 'invoice-1',
	ChargeDate: '2026-11-01T00:00:00.000Z',
	ServiceStartDate: '2026-11-01',
	ServiceEndDate: '2026-11-30',
	ChargeAmount,
	TaxAmount,
});

function mockRecords(...records: unknown[]) {
	jest
		.mocked(doQueryWithPageLimit)
		.mockImplementation((_client, _query, schema) =>
			Promise.resolve(records.map((record) => schema.parse(record))),
		);
}

describe('getSubscriptionInvoiceItems', () => {
	beforeEach(() => {
		jest.resetAllMocks();
	});

	it('only queries the last 13 months of items', async () => {
		jest.mocked(doQueryWithPageLimit).mockResolvedValue([]);

		await getSubscriptionInvoiceItems(zuoraClient, subscriptionNumber, today);

		const query = jest.mocked(doQueryWithPageLimit).mock.calls[0]?.[1];
		expect(query).toContain('ChargeName, AppliedToInvoiceItemId');
		expect(query).toContain(
			"from InvoiceItem where SubscriptionNumber = 'A-S00123456' and ChargeDate >= '2025-11-01T00:00:00'",
		);
	});

	it('returns amounts in pence and parses service dates without changing the charge timestamp', async () => {
		mockRecords(record(10.99, 2.2));

		expect(
			await getSubscriptionInvoiceItems(zuoraClient, subscriptionNumber, today),
		).toEqual([
			{
				...record(1099, 220),
				ServiceStartDate: dayjs.utc('2026-11-01'),
				ServiceEndDate: dayjs.utc('2026-11-30'),
			},
		]);
	});

	it('fails permanently on a fraction of a penny', async () => {
		mockRecords(record(0.001, 0));

		await expect(
			getSubscriptionInvoiceItems(zuoraClient, subscriptionNumber, today),
		).rejects.toThrow(
			new PermanentError('0.001 is not a whole number of pence'),
		);
	});

	it.each(['ServiceStartDate', 'ServiceEndDate'] as const)(
		'rejects an invoice item without %s',
		async (field) => {
			mockRecords({ ...record(10, 0), [field]: undefined });

			await expect(
				getSubscriptionInvoiceItems(zuoraClient, subscriptionNumber, today),
			).rejects.toThrow(field);
		},
	);
});
