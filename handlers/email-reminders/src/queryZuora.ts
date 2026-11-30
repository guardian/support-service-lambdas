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

// Every charge billing on the date; a subscription has a row per charge, so the results are deduplicated afterwards
export const reminderQuery = (billingDate: string, annualOnly: boolean) =>
	`SELECT Subscription.Name, Account.AccountNumber FROM RatePlanCharge WHERE ChargedThroughDate = '${billingDate}'${annualOnly ? " AND BillingPeriod = 'Annual'" : ''} AND Subscription.Status = 'Active' AND Subscription.AutoRenew = true AND SoldToContact.Country = 'United Kingdom'`;

export async function queryZuora(
	input: QueryInput,
	now: dayjs.Dayjs,
	services: QueryServices,
): Promise<QueryOutput> {
	const date = input.date ?? today(now);
	const job = await services.submitQuery(
		`email-reminders-${date}`,
		billingOffsets.map(({ daysBefore, annualOnly }) => ({
			name: queryName(daysBefore),
			query: reminderQuery(billingDateFor(date, daysBefore), annualOnly),
		})),
	);
	logger.log(`submitted query ${job.id} for ${date}`);
	return { jobId: job.id, date };
}
