import { z } from 'zod';
import { sendEmail } from '@modules/email/email';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { buildPaymentFailedEmail } from '../paymentFailedEmail';
import { getPaymentFailedEmailData } from '../zuora/paymentFailedEmailData';
import { parseStepInput } from './stepInput';

const sendPaymentFailedEmailInputSchema = z.object({
	subscriptionNumber: subscriptionNumberSchema,
	accountNumber: z.string().min(1),
	invoiceIdsToBalance: z.tuple([z.string().min(1)]).rest(z.string().min(1)),
});

/**
 * Sent when the cancellation was backdated to an unpaid period.
 */
export const handler = async (
	event: unknown,
): Promise<Record<string, never>> => {
	logger.resetContext();
	const input = parseStepInput(sendPaymentFailedEmailInputSchema, event);
	logger.mutableAddContext(input.subscriptionNumber);
	const stage = stageFromEnvironment();
	const zuoraClient = await ZuoraClient.create(stage);
	const emailMessage = buildPaymentFailedEmail(
		await getPaymentFailedEmailData(zuoraClient, {
			subscriptionNumber: input.subscriptionNumber,
			accountNumber: input.accountNumber,
			unpaidInvoiceId: input.invoiceIdsToBalance[0],
		}),
	);
	await sendEmail(stage, emailMessage, logger.log.bind(logger));
	return {};
};
