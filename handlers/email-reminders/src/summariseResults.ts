import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import type { Outcome, SummariseInput } from './stepData';
import { outcomeSchema } from './stepData';

export type SummariseServices = {
	getFile: (key: string) => Promise<string>;
	putFile: (key: string, body: string) => Promise<void>;
};

export type Summary = {
	billingDate: string;
	subscriptions: number;
	emails: { renewalReminder: number; endOfOffer: number };
	notDue: number;
	ineligible: number;
	unsupported: Record<string, number>;
	chargeNotBilling: number;
	failed: number;
};

// See https://docs.aws.amazon.com/step-functions/latest/dg/input-output-resultwriter.html
const resultFilesSchema = z.array(z.object({ Key: z.string() })).default([]);
const manifestSchema = z.object({
	ResultFiles: z.object({
		SUCCEEDED: resultFilesSchema,
		FAILED: resultFilesSchema,
	}),
});
const succeededFileSchema = z.array(
	z.object({
		Output: z
			.string()
			.transform((output) => outcomeSchema.parse(JSON.parse(output))),
	}),
);
const failedFileSchema = z.array(z.unknown());

export function summarise(
	billingDate: string,
	outcomes: Outcome[],
	failed: number,
): Summary {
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
		billingDate,
		subscriptions: outcomes.length + failed,
		emails: {
			renewalReminder: count('renewalReminder'),
			endOfOffer: count('endOfOffer'),
		},
		notDue: count('notDue'),
		ineligible: count('ineligible'),
		unsupported,
		chargeNotBilling: count('chargeNotBilling'),
		failed,
	};
}

export async function summariseResults(
	{ billingDate, folder, manifestKey }: SummariseInput,
	services: SummariseServices,
): Promise<Summary> {
	const manifest = manifestSchema.parse(
		JSON.parse(await services.getFile(manifestKey)),
	);
	const outcomes: Outcome[] = [];
	for (const { Key } of manifest.ResultFiles.SUCCEEDED) {
		const results = succeededFileSchema.parse(
			JSON.parse(await services.getFile(Key)),
		);
		outcomes.push(...results.map((result) => result.Output));
	}
	let failed = 0;
	for (const { Key } of manifest.ResultFiles.FAILED) {
		failed += failedFileSchema.parse(
			JSON.parse(await services.getFile(Key)),
		).length;
	}

	const summary = summarise(billingDate, outcomes, failed);
	const key = `${folder}/summary.json`;
	await services.putFile(key, JSON.stringify(summary, null, 2));
	logger.log(`wrote summary to ${key}`, summary);
	return summary;
}
