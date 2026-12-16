import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';

// Escapes a value for use as a ZOQL string literal, including the surrounding quotes.
// ZOQL escapes quotes and backslashes with a backslash.
export const zoqlString = (untrusted: string): string => {
	if (/\p{Cc}/u.test(untrusted)) {
		throw new Error(
			`control characters can't be inserted into a ZOQL query: ${JSON.stringify(untrusted)}`,
		);
	}
	return `'${untrusted.replace(/[\\'"]/g, (c) => `\\${c}`)}'`;
};

// Tagged template that escapes and quotes every interpolated value, e.g.
// zoql`select Id from Account where AccountNumber = ${accountNumber}`
export const zoql = (
	strings: TemplateStringsArray,
	...values: string[]
): string =>
	strings.reduce(
		(query, part, i) =>
			query + part + (i < values.length ? zoqlString(values[i]!) : ''),
		'',
	);

export const doQuery = async <T>(
	zuoraClient: ZuoraClient,
	query: string,
	queryResponseSchema: z.Schema<T>,
): Promise<T> => {
	logger.log('Querying Zuora:', query);

	const body = JSON.stringify({
		queryString: query,
	});

	return await zuoraClient.post('/v1/action/query', body, queryResponseSchema);
};

export async function doQueryWithPageLimit<T>(
	zuoraClient: ZuoraClient,
	query: string,
	recordSchema: z.ZodType<T>,
	maxPages: number,
): Promise<T[]> {
	z.number().int().positive().parse(maxPages);
	const pageSchema = z.object({
		done: z.boolean(),
		records: z.array(recordSchema).default([]),
		queryLocator: z.string().min(1).nullish(),
	});
	let page = await doQuery(zuoraClient, query, pageSchema);
	const records = [...page.records];
	let pages = 1;
	while (!page.done) {
		if (pages >= maxPages) {
			throw new Error(`ZOQL query exceeded page limit of ${maxPages}`);
		}
		if (!page.queryLocator) {
			throw new Error('Missing ZOQL query locator');
		}
		page = await zuoraClient.post(
			'/v1/action/queryMore',
			JSON.stringify({ queryLocator: page.queryLocator }),
			pageSchema,
		);
		records.push(...page.records);
		pages++;
	}
	return records;
}
