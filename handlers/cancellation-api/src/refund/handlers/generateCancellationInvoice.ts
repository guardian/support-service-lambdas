import dayjs from 'dayjs';
import { z } from 'zod';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { createRefundStepHandler } from '../refundStepHandler';
import { refundWorkflowInputSchema } from '../refundWorkflowInput';
import { generateAndPostNegativeInvoice } from '../zuora/negativeInvoice';

const generateCancellationInvoiceInputSchema = refundWorkflowInputSchema.pick({
	subscriptionNumber: true,
	cancellationBillingDate: true,
});

const generateCancellationInvoiceOutputSchema = z.object({
	negativeInvoiceId: z.string(),
});

export const handler = createRefundStepHandler(
	generateCancellationInvoiceInputSchema,
	generateCancellationInvoiceOutputSchema,
	generateCancellationInvoice,
);

async function generateCancellationInvoice(
	zuoraClient: ZuoraClient,
	{
		subscriptionNumber,
		cancellationBillingDate,
	}: z.output<typeof generateCancellationInvoiceInputSchema>,
) {
	const negativeInvoiceId = await generateAndPostNegativeInvoice(zuoraClient, {
		subscriptionNumber,
		targetDate: cancellationBillingDate,
		today: dayjs(),
	});
	return { negativeInvoiceId };
}
