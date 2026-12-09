import dayjs from 'dayjs';
import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getRecentInvoiceSummary } from '../../cancel/cancellationDates';
import { PermanentError } from '../permanentError';
import { type RefundBasis, serviceStart } from '../reconciliationPlan';
import { refundWorkflowInputSchema } from '../refundWorkflowInput';
import { parseStepInput } from './stepInput';

const calculateRefundInputSchema = refundWorkflowInputSchema.pick({
	subscriptionNumber: true,
	cancellationBillingDate: true,
	cancellationEffectiveDate: true,
});

const legacyCreditHandoffSchema = z.object({
	status: z.literal('Failed'),
	invoiceIdsToBalance: z.array(z.string().min(1)).min(1),
});

export const handler = async (event: unknown) => {
	logger.resetContext();
	// Old graphs still invoke CalculateCredit; balancing already has the IDs - this line can be deleted after 14 days
	if (legacyCreditHandoffSchema.safeParse(event).success) {
		return {};
	}
	const input = parseStepInput(calculateRefundInputSchema, event);
	logger.mutableAddContext(input.subscriptionNumber);
	const zuoraClient = await ZuoraClient.create(stageFromEnvironment());
	return {
		refundBasis: calculateRefundBasis(
			input,
			await getRecentInvoiceSummary(
				zuoraClient,
				input.subscriptionNumber,
				dayjs(input.cancellationBillingDate),
			),
		),
	};
};

export function calculateRefundBasis(
	{
		cancellationEffectiveDate: effectiveDate,
	}: Pick<
		z.infer<typeof calculateRefundInputSchema>,
		'cancellationEffectiveDate'
	>,
	{
		postedInvoices,
		subscriptionInvoiceItems: items,
	}: Awaited<ReturnType<typeof getRecentInvoiceSummary>>,
): RefundBasis {
	const invoiceIds = postedInvoices
		.filter(({ id }) => serviceStart(items, id) >= effectiveDate)
		.map(({ id }) => id);
	if (invoiceIds.some((id, index) => id !== postedInvoices[index]?.id)) {
		throw new PermanentError(
			'Refund periods do not cover consecutive latest invoices',
		);
	}
	return { invoiceIds };
}
