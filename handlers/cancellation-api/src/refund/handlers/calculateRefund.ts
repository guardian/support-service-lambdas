import { z } from 'zod';
import { parseStepInput } from './stepInput';

const legacyCreditHandoffSchema = z.object({
	status: z.literal('Failed'),
	invoiceIdsToBalance: z.array(z.string().min(1)).min(1),
});

export const handler = async (event: unknown) => {
	parseStepInput(legacyCreditHandoffSchema, event);
	return Promise.resolve({});
};
