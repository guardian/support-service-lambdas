import { z } from 'zod';
import { slotHourRateUsd } from './reportConfig';

const slotMilliseconds = z
	.string()
	.regex(/^\d+$/)
	.transform(Number)
	.pipe(z.number().int().nonnegative());

export function estimateQueryUsage(totalSlotMs: unknown) {
	const result = slotMilliseconds.safeParse(totalSlotMs);
	if (!result.success) {
		return undefined;
	}

	const slotHours = result.data / 3_600_000;
	return { slotHours, estimatedCostUsd: slotHours * slotHourRateUsd };
}

export type QueryUsage = NonNullable<ReturnType<typeof estimateQueryUsage>>;
