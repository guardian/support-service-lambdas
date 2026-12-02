import dayjs from 'dayjs';
import { subscriptionNumberSchema } from '../src/identifiers';
import { getUnpaidSubscriptionInvoices } from '../src/unpaidSubscriptionInvoices';
import { ZuoraClient } from '../src/zuoraClient';

const client = new ZuoraClient({
	getAuthorisation: () =>
		Promise.resolve({ baseUrl: 'https://example.invalid', authHeaders: {} }),
});
const subscriptionNumber = subscriptionNumberSchema.parse('A-S123');
const today = dayjs('2026-12-02');

function invoices() {
	return getUnpaidSubscriptionInvoices(
		client,
		subscriptionNumber,
		'account-1',
		today,
	);
}

beforeEach(() => {
	jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
	jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => jest.restoreAllMocks());

it('queries only outstanding posted invoices within 13 months and filters unrelated subscriptions', async () => {
	const fetch = jest
		.spyOn(global, 'fetch')
		.mockResolvedValueOnce(
			Response.json({
				done: true,
				records: [{ Id: 'newest' }, { Id: 'other-sub' }, { Id: 'older' }],
			}),
		)
		.mockResolvedValueOnce(
			Response.json({
				done: true,
				records: [{ ServiceStartDate: '2026-12-01' }],
			}),
		)
		.mockResolvedValueOnce(Response.json({ done: true, records: [] }))
		.mockResolvedValueOnce(
			Response.json({
				done: true,
				records: [{ ServiceStartDate: '2026-11-01' }],
			}),
		);
	expect(await invoices()).toEqual([
		{ id: 'newest', serviceStartDates: [dayjs('2026-12-01')] },
		{ id: 'older', serviceStartDates: [dayjs('2026-11-01')] },
	]);
	expect(fetch).toHaveBeenCalledTimes(4);
	expect(fetch).toHaveBeenNthCalledWith(
		1,
		'https://example.invalid/v1/action/query',
		expect.objectContaining({
			body: JSON.stringify({
				queryString:
					"SELECT Id FROM Invoice WHERE AccountId = 'account-1' AND InvoiceDate >= '2025-11-02' AND Status = 'Posted' AND Balance > 0",
			}),
		}),
	);
	for (const [index, id] of ['newest', 'other-sub', 'older'].entries()) {
		expect(fetch).toHaveBeenNthCalledWith(
			index + 2,
			'https://example.invalid/v1/action/query',
			expect.objectContaining({
				body: JSON.stringify({
					queryString: `SELECT ServiceStartDate FROM InvoiceItem WHERE InvoiceId = '${id}' AND SubscriptionNumber = 'A-S123'`,
				}),
			}),
		);
	}
});

it('rejects an account invoice query needing more than one page before any item reads', async () => {
	const fetch = jest.spyOn(global, 'fetch').mockResolvedValueOnce(
		Response.json({
			done: false,
			queryLocator: 'page-2',
			records: [{ Id: 'invoice-1' }],
		}),
	);
	await expect(invoices()).rejects.toThrow('page limit of 1');
	expect(fetch).toHaveBeenCalledTimes(1);
});

it('makes no item lookups when there are no outstanding invoices', async () => {
	const fetch = jest
		.spyOn(global, 'fetch')
		.mockResolvedValueOnce(Response.json({ done: true, records: [] }));
	expect(await invoices()).toEqual([]);
	expect(fetch).toHaveBeenCalledTimes(1);
});

it.each(['account invoice', 'subscription item'])(
	'propagates a failed %s lookup rather than assuming no debt',
	async (lookup) => {
		const fetch = jest.spyOn(global, 'fetch');
		if (lookup === 'subscription item') {
			fetch.mockResolvedValueOnce(
				Response.json({ done: true, records: [{ Id: 'invoice-1' }] }),
			);
		}
		fetch.mockRejectedValueOnce(new Error('Read failed'));
		await expect(invoices()).rejects.toThrow();
	},
);
