import type { z } from 'zod';
import { getCallerInfo } from '@modules/logger/getCallerInfo';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { parseStepInput } from './handlers/stepInput';

export function createRefundStepHandler<
	InputSchema extends z.ZodType<{ subscriptionNumber: string }>,
	OutputSchema extends z.ZodType,
>(
	inputSchema: InputSchema,
	outputSchema: OutputSchema,
	run: (
		client: ZuoraClient,
		input: z.output<InputSchema>,
	) => Promise<z.output<OutputSchema>>,
) {
	const handler = async (event: unknown): Promise<z.input<OutputSchema>> => {
		const input = parseStepInput(inputSchema, event);
		logger.mutableAddContext(input.subscriptionNumber);
		const client = await ZuoraClient.create(stageFromEnvironment());
		return outputSchema.encode(await run(client, input));
	};
	return logger.withContext(
		logger.wrapFn(handler, run.name, getCallerInfo(), ([event]) => ({
			logOnEntryOnly: [event],
		})),
		undefined,
		true,
	);
}
