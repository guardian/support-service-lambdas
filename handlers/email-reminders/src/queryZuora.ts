import type dayjs from 'dayjs';
import { logger } from '@modules/logger/logger';
import type { NamedQuery } from '@modules/zuora/batchQuery';
import type { QueryInput, QueryOutput } from './stepData';
import { billingDateFor, billingOffsets, today } from './stepData';

export type QueryServices = {
	submitQuery: (name: string, queries: NamedQuery[]) => Promise<{ id: string }>;
};

// Names the query, and so its results batch, for each offset
export const queryName = (daysBefore: number) => `days-before-${daysBefore}`;

// Once the bill run has billed a charge, its charged-through date moves on to the end of the new period and its
// processed-through date becomes the billing date, so on the billing date itself either may match
const billsOn = (billingDate: string, daysBefore: number) =>
	daysBefore === 0
		? `(ChargedThroughDate = '${billingDate}' OR ProcessedThroughDate = '${billingDate}')`
		: `ChargedThroughDate = '${billingDate}'`;

// Adding a predicate to exclude Contributors here made the query exceed 20 minutes so we filter them out after fetching.
export const reminderQuery = (
	billingDate: string,
	{ daysBefore, annualOnly }: { daysBefore: number; annualOnly: boolean },
) =>
	`SELECT Subscription.Name, Account.AccountNumber, Product.Name FROM RatePlanCharge WHERE ${billsOn(billingDate, daysBefore)}${annualOnly ? " AND BillingPeriod = 'Annual'" : ''} AND Subscription.Status = 'Active' AND Subscription.AutoRenew = true AND (Account.Currency = 'GBP' OR SoldToContact.Country = 'United Kingdom' OR BillToContact.Country = 'United Kingdom')`;

export async function queryZuora(
	input: QueryInput,
	now: dayjs.Dayjs,
	services: QueryServices,
): Promise<QueryOutput> {
	const date = input.date ?? today(now);
	const job = await services.submitQuery(
		`email-reminders-${date}`,
		billingOffsets.map((offset) => ({
			name: queryName(offset.daysBefore),
			query: reminderQuery(billingDateFor(date, offset.daysBefore), offset),
		})),
	);
	logger.log(`submitted query ${job.id} for ${date}`);
	return { jobId: job.id, date };
}
