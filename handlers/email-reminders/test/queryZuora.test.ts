import dayjs from 'dayjs';
import { logger } from '@modules/logger/logger';
import type { NamedQuery } from '@modules/zuora/batchQuery';
import { queryZuora } from '../src/queryZuora';
import { queryInputSchema } from '../src/stepData';

describe('queryZuora', () => {
	beforeEach(() => {
		jest.spyOn(logger, 'log').mockImplementation(() => undefined);
	});

	afterEach(() => jest.restoreAllMocks());

	const submitQuery = jest.fn<Promise<{ id: string }>, [string, NamedQuery[]]>(
		() => Promise.resolve({ id: 'job1' }),
	);

	it('defaults to today in London, querying each offset with annual only 14 days ahead', async () => {
		// 23:30 UTC in summer is already the next day in London
		const now = dayjs('2026-06-30T23:30:00Z');

		await expect(queryZuora({}, now, { submitQuery })).resolves.toEqual({
			jobId: 'job1',
			date: '2026-07-01',
		});
		const [name, queries] = submitQuery.mock.calls[0] ?? [];
		expect(name).toBe('email-reminders-2026-07-01');
		expect(queries?.map((q) => q.name)).toEqual([
			'days-before-14',
			'days-before-7',
			'days-before-0',
		]);
		expect(queries?.[0]?.query).toContain(
			"ChargedThroughDate = '2026-07-15' AND BillingPeriod = 'Annual' AND",
		);
		expect(queries?.[1]?.query).toContain(
			"ChargedThroughDate = '2026-07-08' AND Subscription",
		);
		expect(queries?.[2]?.query).toContain(
			"(ChargedThroughDate = '2026-07-01' OR ProcessedThroughDate = '2026-07-01') AND Subscription",
		);
		for (const { query } of queries ?? []) {
			expect(query).toContain(
				'SELECT Subscription.Name, Account.AccountNumber, Product.Name FROM RatePlanCharge',
			);
			expect(query).not.toContain("Product.Name != 'Contributor'");
			expect(query).toContain(
				"AND Subscription.Status = 'Active' AND Subscription.AutoRenew = true AND (Account.Currency = 'GBP' OR SoldToContact.Country = 'United Kingdom' OR BillToContact.Country = 'United Kingdom')",
			);
		}
	});

	it('uses the date it is given', async () => {
		await expect(
			queryZuora({ date: '2026-11-27' }, dayjs(), { submitQuery }),
		).resolves.toEqual({ jobId: 'job1', date: '2026-11-27' });
	});
});

describe('queryInputSchema', () => {
	it('rejects dates that do not exist rather than rolling them over', () => {
		expect(queryInputSchema.safeParse({ date: '2026-02-30' }).success).toBe(
			false,
		);
		expect(queryInputSchema.safeParse({ date: '2026-02-28' }).success).toBe(
			true,
		);
	});
});
