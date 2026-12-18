import dayjs from 'dayjs';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { refundWorkflowInputSchema } from '../refundWorkflowInput';
import { generateAndPostNegativeInvoice } from '../zuora/negativeInvoice';
import { parseStepInput } from './stepInput';

const generateCancellationInvoiceInputSchema = refundWorkflowInputSchema.pick({
	subscriptionNumber: true,
	cancellationBillingDate: true,
	cancellationEffectiveDate: true,
});

export const handler = async (
	event: unknown,
): Promise<{ negativeInvoiceId: string } | { refundDue: false }> => {
	logger.resetContext();
	const {
		subscriptionNumber,
		cancellationBillingDate,
		cancellationEffectiveDate,
	} = parseStepInput(generateCancellationInvoiceInputSchema, event);
	logger.mutableAddContext(subscriptionNumber);
	const zuoraClient = await ZuoraClient.create(stageFromEnvironment());
	const result = await generateAndPostNegativeInvoice(zuoraClient, {
		subscriptionNumber,
		targetDate: dayjs(cancellationBillingDate),
		today: dayjs(),
		cancellationEffectiveDate,
	});
	return result.type === 'credit'
		? { negativeInvoiceId: result.invoiceId }
		: { refundDue: false };
};
