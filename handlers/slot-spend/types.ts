import { z } from 'zod';

const slotSpendQueryRowSchema = z.object({
	channel: z.string(),
	test_name: z.string(),
	total_spend: z.number(),
});

export const slotSpendQueryRowsSchema = z.array(slotSpendQueryRowSchema);
