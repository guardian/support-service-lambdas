import dayjs from 'dayjs';
import { subscriptionNumberSchema } from '../src/identifiers';
import { getInvoiceServiceStartDates } from '../src/invoiceServiceStartDates';
import { ZuoraClient } from '../src/zuoraClient';

const client = new ZuoraClient({
	getAuthorisation: () =>
		Promise.resolve({ baseUrl: 'https://example.invalid', authHeaders: {} }),
});
const subscriptionNumber = subscriptionNumberSchema.parse('A-S123');
const item = { ServiceStartDate: '2026-11-01' };

beforeEach(() => {
	jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
	jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(() => jest.restoreAllMocks());

// taken from unmerged PR #3960
// Adapted tests exercise the real bounded reader and Dayjs start dates, rather than
// mocking doQuery and expecting PermanentError for unrelated or multi-page invoices.
describe('getInvoiceServiceStartDates', () => {
	it('returns subscription-specific service dates without conflating due dates', async () => {
		const fetch = jest.spyOn(global, 'fetch').mockResolvedValueOnce(
			Response.json({
				done: true,
				records: [item, { ...item, ServiceStartDate: '2026-10-01' }],
			}),
		);
		expect(
			await getInvoiceServiceStartDates(
				client,
				subscriptionNumber,
				'invoice-1',
			),
		).toEqual([dayjs('2026-11-01'), dayjs('2026-10-01')]);
		expect(fetch).toHaveBeenCalledWith(
			'https://example.invalid/v1/action/query',
			expect.objectContaining({
				body: JSON.stringify({
					queryString:
						"SELECT ServiceStartDate FROM InvoiceItem WHERE InvoiceId = 'invoice-1' AND SubscriptionNumber = 'A-S123'",
				}),
			}),
		);
	});

	it('returns no items when the account invoice is for another subscription', async () => {
		jest
			.spyOn(global, 'fetch')
			.mockResolvedValueOnce(Response.json({ done: true, records: [] }));
		expect(
			await getInvoiceServiceStartDates(
				client,
				subscriptionNumber,
				'invoice-1',
			),
		).toEqual([]);
	});

	it('rejects invoice items exceeding the explicit one-page limit', async () => {
		const fetch = jest
			.spyOn(global, 'fetch')
			.mockResolvedValueOnce(
				Response.json({ done: false, queryLocator: 'page-2', records: [item] }),
			);
		await expect(
			getInvoiceServiceStartDates(client, subscriptionNumber, 'invoice-1'),
		).rejects.toThrow('page limit of 1');
		expect(fetch).toHaveBeenCalledTimes(1);
	});
});

it.each([
	{ ...item, ServiceStartDate: 'invalid' },
	{ ...item, ServiceStartDate: '2026-02-30' },
])('rejects invalid dates before Dayjs conversion: %j', async (invalidItem) => {
	jest.spyOn(global, 'fetch').mockResolvedValueOnce(
		Response.json({
			done: true,
			records: [invalidItem],
		}),
	);
	await expect(
		getInvoiceServiceStartDates(client, subscriptionNumber, 'invoice-1'),
	).rejects.toThrow();
});
