import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import type { BatchQueryJob } from '@modules/zuora/batchQuery';
import { queryName } from './queryZuora';
import type {
	FetchInput,
	FetchOutput,
	ProcessorInput,
	QueryRow,
} from './stepData';
import { billingDateFor, billingOffsets, queryRowSchema } from './stepData';

export type FetchServices = {
	getJob: (jobId: string) => Promise<BatchQueryJob>;
	getFile: (fileId: string) => Promise<string>;
	putFile: (key: string, body: string) => Promise<void>;
};

// The state machine retries on this error name until the query completes
export class QueryNotCompleteError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'QueryNotCompleteError';
	}
}

const inProgressStatuses = ['submitted', 'pending', 'executing'];

export async function fetchResults(
	{ jobId, date, executionName }: FetchInput,
	services: FetchServices,
): Promise<FetchOutput> {
	const job = await services.getJob(jobId);
	if (inProgressStatuses.includes(job.status)) {
		throw new QueryNotCompleteError(`query ${jobId} is ${job.status}`);
	}
	if (job.status !== 'completed') {
		throw new Error(`query ${jobId} failed: ${JSON.stringify(job)}`);
	}
	const items: ProcessorInput[] = [];
	for (const { daysBefore } of billingOffsets) {
		const batch = job.batches.find((b) => b.name === queryName(daysBefore));
		if (batch?.fileId === undefined) {
			throw new Error(
				`query ${jobId} has no results for ${queryName(daysBefore)}: ${JSON.stringify(job)}`,
			);
		}
		const billingDate = billingDateFor(date, daysBefore);
		const rows = parseSubscriptions(await services.getFile(batch.fileId));
		logger.log(
			`${rows.length} subscriptions (${batch.recordCount} charges) billing on ${billingDate}, ${daysBefore} days before`,
		);
		items.push(...rows.map((row) => ({ ...row, billingDate, daysBefore })));
	}
	const folder = `${date}/${executionName}`;
	const key = `${folder}/subscriptions.json`;
	await services.putFile(key, JSON.stringify(items));
	logger.log(`wrote ${items.length} items to ${key}`);
	return { date, folder, key, count: items.length };
}

const csvRowsSchema = z.array(z.array(z.string()));

// The query returns a row per charge, so a subscription can appear several times
export function parseSubscriptions(csv: string): QueryRow[] {
	const [header, ...rows] = csvRowsSchema.parse(
		parse(csv, {
			relax_column_count: true,
			skip_empty_lines: true,
			trim: true,
		}),
	);
	const columns = header ?? [];
	const subscriptionColumn = columns.indexOf('Subscription.Name');
	const accountColumn = columns.indexOf('Account.AccountNumber');
	const productColumn = columns.indexOf('Product.Name');
	if (
		subscriptionColumn === -1 ||
		accountColumn === -1 ||
		productColumn === -1
	) {
		throw new Error(`unexpected query result columns: ${columns.join(',')}`);
	}
	const bySubscription = new Map<string, QueryRow>();
	for (const values of rows) {
		const productName = values[productColumn];
		if (values.length !== columns.length || !productName) {
			throw new Error(
				'unexpected query result row: missing or invalid product',
			);
		}
		if (productName === 'Contributor') {
			continue;
		}
		const item = queryRowSchema.parse({
			subscriptionNumber: values[subscriptionColumn],
			accountNumber: values[accountColumn],
		});
		bySubscription.set(item.subscriptionNumber, item);
	}
	return [...bySubscription.values()];
}
