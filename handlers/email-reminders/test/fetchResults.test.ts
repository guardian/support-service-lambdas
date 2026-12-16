import { logger } from '@modules/logger/logger';
import type { BatchQueryJob } from '@modules/zuora/batchQuery';
import {
	fetchResults,
	parseSubscriptions,
	QueryNotCompleteError,
} from '../src/fetchResults';

describe('parseSubscriptions', () => {
	it('returns one item per subscription', () => {
		const csv = [
			'Subscription.Name,Account.AccountNumber,Product.Name',
			'A-S00000001,A00000001,Contributor',
			'A-S00000001,A00000001,Supporter Plus',
			'A-S00000001,A00000001,Supporter Plus',
			'A-S00000002,A00000002,"Product, with comma"',
			'A-S00000001,A00000001,"Contributor"',
			'A-S00000003,A00000003,Contributor',
			'',
		].join('\r\n');

		expect(parseSubscriptions(csv)).toEqual([
			{ subscriptionNumber: 'A-S00000001', accountNumber: 'A00000001' },
			{ subscriptionNumber: 'A-S00000002', accountNumber: 'A00000002' },
		]);
	});

	it('fails on unexpected columns', () => {
		expect(() => parseSubscriptions('Name,AccountNumber\nA-S1,A1')).toThrow(
			'unexpected query result columns',
		);
		expect(() =>
			parseSubscriptions('Subscription.Name,Account.AccountNumber\nA-S1,A1'),
		).toThrow('unexpected query result columns');
	});

	it('handles quoted newlines and escaped quotes in product names', () => {
		expect(
			parseSubscriptions(
				'Subscription.Name,Account.AccountNumber,Product.Name\n' +
					'A-S00000001,A00000001,"Product, with ""quotes""\nand a newline"',
			),
		).toEqual([
			{ subscriptionNumber: 'A-S00000001', accountNumber: 'A00000001' },
		]);
	});

	it('rejects malformed CSV', () => {
		expect(() =>
			parseSubscriptions(
				'Subscription.Name,Account.AccountNumber,Product.Name\nA-S1,A1,"unfinished',
			),
		).toThrow();
	});

	it('fails when a row is missing its product name', () => {
		expect(() =>
			parseSubscriptions(
				'Subscription.Name,Account.AccountNumber,Product.Name\nA-S1,A1,',
			),
		).toThrow('unexpected query result row');
	});
});

describe('fetchResults', () => {
	beforeEach(() => {
		jest.spyOn(logger, 'log').mockImplementation(() => undefined);
	});

	afterEach(() => jest.restoreAllMocks());

	const services = (job: Partial<BatchQueryJob>) => ({
		getJob: () =>
			Promise.resolve({ id: 'job1', batches: [], ...job } as BatchQueryJob),
		getFile: (fileId: string) =>
			Promise.resolve(
				'Subscription.Name,Account.AccountNumber,Product.Name\n' +
					(fileId === 'file7'
						? 'A-S00000001,A00000001,Supporter Plus\nA-S00000001,A00000001,Contributor'
						: fileId === 'file0'
							? 'A-S00000002,A00000002,Supporter Plus\nA-S00000003,A00000003,Contributor'
							: ''),
			),
		putFile: jest.fn(() => Promise.resolve()),
	});

	const input = {
		jobId: 'job1',
		date: '2026-12-11',
		executionName: 'exec1',
	};

	const batches = [
		{ name: 'days-before-14', fileId: 'file14', recordCount: 0 },
		{ name: 'days-before-7', fileId: 'file7', recordCount: 2 },
		{ name: 'days-before-0', fileId: 'file0', recordCount: 1 },
	];

	it('writes the subscriptions for each offset to S3 once the query completes', async () => {
		const deps = services({ status: 'completed', batches });

		await expect(fetchResults(input, deps)).resolves.toEqual({
			date: '2026-12-11',
			folder: '2026-12-11/exec1',
			key: '2026-12-11/exec1/subscriptions.json',
			count: 2,
		});
		expect(deps.putFile).toHaveBeenCalledWith(
			'2026-12-11/exec1/subscriptions.json',
			JSON.stringify([
				{
					subscriptionNumber: 'A-S00000001',
					accountNumber: 'A00000001',
					billingDate: '2026-12-18',
					daysBefore: 7,
				},
				{
					subscriptionNumber: 'A-S00000002',
					accountNumber: 'A00000002',
					billingDate: '2026-12-11',
					daysBefore: 0,
				},
			]),
		);
	});

	it('fails when an offset has no results', async () => {
		await expect(
			fetchResults(
				input,
				services({ status: 'completed', batches: batches.slice(0, 2) }),
			),
		).rejects.toThrow('no results for days-before-0');
	});

	it('throws a retryable error while the query is running', async () => {
		await expect(
			fetchResults(input, services({ status: 'executing' })),
		).rejects.toThrow(QueryNotCompleteError);
	});

	it('throws a non-retryable error when the query fails', async () => {
		const result = fetchResults(input, services({ status: 'error' }));
		await expect(result).rejects.toThrow('query job1 failed');
		await expect(result).rejects.not.toThrow(QueryNotCompleteError);
	});
});
