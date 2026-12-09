import dayjs from 'dayjs';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import { z } from 'zod';
import {
	accountNumberSchema,
	subscriptionNumberSchema,
} from '@modules/zuora/identifiers';

dayjs.extend(utc);
dayjs.extend(timezone);

export const isoDateSchema = z.iso.date();

// Each run processes the subscriptions billing this many days after the date; only annual subscriptions get notices 14 days before
export const billingOffsets = [
	{ daysBefore: 14, annualOnly: true },
	{ daysBefore: 7, annualOnly: false },
	{ daysBefore: 0, annualOnly: false },
];

export const today = (now: dayjs.Dayjs): string =>
	now.tz('Europe/London').format('YYYY-MM-DD');

export const billingDateFor = (date: string, daysBefore: number): string =>
	dayjs.utc(date).add(daysBefore, 'day').format('YYYY-MM-DD');

// Data passed between the state machine steps, see cdk/lib/email-reminders.ts

// The date to process, defaulting to today; set it to re-run a day. Subscriptions billing each of billingOffsets later are processed
export const queryInputSchema = z.object({
	date: isoDateSchema.optional(),
});
export type QueryInput = z.infer<typeof queryInputSchema>;

export const queryOutputSchema = z.object({
	jobId: z.string().min(1),
	date: isoDateSchema,
});
export type QueryOutput = z.infer<typeof queryOutputSchema>;

// The state machine adds the execution name so each run's files are kept together in S3
export const fetchInputSchema = queryOutputSchema.extend({
	executionName: z.string().min(1),
});
export type FetchInput = z.infer<typeof fetchInputSchema>;

export type FetchOutput = {
	date: string;
	folder: string;
	key: string;
	count: number;
};

export const queryRowSchema = z.object({
	subscriptionNumber: subscriptionNumberSchema,
	accountNumber: accountNumberSchema,
});
export type QueryRow = z.infer<typeof queryRowSchema>;

// One item per subscription and billing date, read from S3 by the map state and passed to the processor
export const processorInputSchema = queryRowSchema.extend({
	billingDate: isoDateSchema,
	daysBefore: z.number().int(),
});
export type ProcessorInput = z.infer<typeof processorInputSchema>;

export const noticeSchema = z.enum([
	'renewalReminder',
	'endOfOffer',
	'coolingOff',
]);
export type Notice = z.infer<typeof noticeSchema>;

// Whether the email for a notice could be put together: notBuilt when the data rules it out, failed on an error fetching it
export const emailStatusSchema = z.object({
	status: z.enum(['built', 'notBuilt', 'failed']),
	reason: z.string().optional(),
});
export type EmailStatus = z.infer<typeof emailStatusSchema>;

export const noticeOutcomeSchema = z.object({
	outcome: noticeSchema,
	productName: z.string(),
	billingPeriod: z.string(),
	email: emailStatusSchema.optional(),
});
export type NoticeOutcome = z.infer<typeof noticeOutcomeSchema>;

// What the processor decided for a subscription, returned to the map state and counted by the summarise step
export const outcomeSchema = z.union([
	noticeOutcomeSchema,
	z.object({
		outcome: z.enum([
			'notDue',
			'ineligible',
			'unsupported',
			'chargeNotBilling',
		]),
		reason: z.string().optional(),
	}),
]);
export type Outcome = z.infer<typeof outcomeSchema>;

export const isNoticeOutcome = (outcome: Outcome): outcome is NoticeOutcome =>
	noticeSchema.safeParse(outcome.outcome).success;

export const summariseInputSchema = z.object({
	date: isoDateSchema,
	folder: z.string().min(1),
	manifestKey: z.string().min(1),
});
export type SummariseInput = z.infer<typeof summariseInputSchema>;
