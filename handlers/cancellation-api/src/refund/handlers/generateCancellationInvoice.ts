import dayjs from 'dayjs';
import { z } from 'zod';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { createRefundStepHandler } from '../refundStepHandler';
import { refundWorkflowInputSchema } from '../refundWorkflowInput';
import { generateAndPostNegativeInvoice } from '../zuora/negativeInvoice';

const generateCancellationInvoiceInputSchema = refundWorkflowInputSchema.pick({
	subscriptionNumber: true,
	cancellationBillingDate: true,
	cancellationEffectiveDate: true,
});

const generateCancellationInvoiceOutputSchema = z.union([
	z.object({ negativeInvoiceId: z.string() }),
	z.object({ refundDue: z.literal(false) }),
]);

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
		cancellationEffectiveDate,
	}: z.output<typeof generateCancellationInvoiceInputSchema>,
): Promise<z.output<typeof generateCancellationInvoiceOutputSchema>> {
	const result = await generateAndPostNegativeInvoice(zuoraClient, {
		subscriptionNumber,
		targetDate: cancellationBillingDate,
		today: dayjs(),
		cancellationEffectiveDate,
	});
	return result.type === 'credit'
		? { negativeInvoiceId: result.invoiceId }
		: { refundDue: false };
}
