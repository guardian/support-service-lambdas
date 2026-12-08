import { z } from 'zod';

export const BigQueryResultSchema = z.object({
	channel: z.string(),
	test_name: z.string(),
	total_spend: z.number(),
});
