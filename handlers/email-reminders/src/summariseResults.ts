import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import type { Outcome, SummariseInput } from './stepData';
import {
	billingDateFor,
	billingOffsets,
	outcomeSchema,
	processorInputSchema,
} from './stepData';

export type SummariseServices = {
	getFile: (key: string) => Promise<string>;
	putFile: (key: string, body: string) => Promise<void>;
};

export type OffsetSummary = {
	daysBefore: number;
	billingDate: string;
	subscriptions: number;
	emails: { renewalReminder: number; endOfOffer: number; coolingOff: number };
	notDue: number;
	ineligible: number;
	unsupported: Record<string, number>;
	chargeNotBilling: number;
	failed: number;
};

export type Summary = {
	date: string;
	subscriptions: number;
	failed: number;
	byDaysBefore: OffsetSummary[];
};

// See https://docs.aws.amazon.com/step-functions/latest/dg/input-output-resultwriter.html
const resultFilesSchema = z.array(z.object({ Key: z.string() })).default([]);
const manifestSchema = z.object({
	ResultFiles: z.object({
		SUCCEEDED: resultFilesSchema,
		FAILED: resultFilesSchema,
	}),
});
const inputSchema = z
	.string()
	.transform((input) => processorInputSchema.parse(JSON.parse(input)));
const succeededFileSchema = z.array(
	z.object({
		Input: inputSchema,
		Output: z
			.string()
			.transform((output) => outcomeSchema.parse(JSON.parse(output))),
	}),
);
const failedFileSchema = z.array(z.object({ Input: inputSchema }));

export type Result = { daysBefore: number; outcome: Outcome | 'failed' };

function summariseOffset(
	daysBefore: number,
	billingDate: string,
	results: Result[],
): OffsetSummary {
	const outcomes = results.flatMap((r) =>
		r.outcome === 'failed' ? [] : [r.outcome],
	);
	const count = (outcome: Outcome['outcome']) =>
		outcomes.filter((o) => o.outcome === outcome).length;
	const unsupported: Record<string, number> = {};
	for (const { outcome, reason } of outcomes) {
		if (outcome === 'unsupported') {
			const key = reason ?? 'unknown';
			unsupported[key] = (unsupported[key] ?? 0) + 1;
		}
	}
	return {
		daysBefore,
		billingDate,
		subscriptions: results.length,
		emails: {
			renewalReminder: count('renewalReminder'),
			endOfOffer: count('endOfOffer'),
			coolingOff: count('coolingOff'),
		},
		notDue: count('notDue'),
		ineligible: count('ineligible'),
		unsupported,
		chargeNotBilling: count('chargeNotBilling'),
		failed: results.length - outcomes.length,
	};
}

export function summarise(date: string, results: Result[]): Summary {
	return {
		date,
		subscriptions: results.length,
		failed: results.filter((r) => r.outcome === 'failed').length,
		byDaysBefore: billingOffsets.map(({ daysBefore }) =>
			summariseOffset(
				daysBefore,
				billingDateFor(date, daysBefore),
				results.filter((r) => r.daysBefore === daysBefore),
			),
		),
	};
}

export async function summariseResults(
	{ date, folder, manifestKey }: SummariseInput,
	services: SummariseServices,
): Promise<Summary> {
	const manifest = manifestSchema.parse(
		JSON.parse(await services.getFile(manifestKey)),
	);
	const results: Result[] = [];
	for (const { Key } of manifest.ResultFiles.SUCCEEDED) {
		const file = succeededFileSchema.parse(
			JSON.parse(await services.getFile(Key)),
		);
		results.push(
			...file.map(({ Input, Output }) => ({
				daysBefore: Input.daysBefore,
				outcome: Output,
			})),
		);
	}
	for (const { Key } of manifest.ResultFiles.FAILED) {
		const file = failedFileSchema.parse(
			JSON.parse(await services.getFile(Key)),
		);
		results.push(
			...file.map(({ Input }) => ({
				daysBefore: Input.daysBefore,
				outcome: 'failed' as const,
			})),
		);
	}

	const summary = summarise(date, results);
	const key = `${folder}/summary.json`;
	await services.putFile(key, JSON.stringify(summary, null, 2));
	logger.log(`wrote summary to ${key}`, summary);
	return summary;
}
