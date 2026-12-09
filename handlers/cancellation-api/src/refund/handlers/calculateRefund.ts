import dayjs from 'dayjs';
import type { z } from 'zod';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getRecentInvoiceSummary } from '../../cancel/cancellationDates';
import { PermanentError } from '../permanentError';
import {
	planSettledRefund,
	type RefundBasis,
	serviceStart,
	settlementSnapshotSchema,
} from '../reconciliationPlan';
import { refundWorkflowInputSchema } from '../refundWorkflowInput';
import { parseStepInput } from './stepInput';

const calculateRefundInputSchema = refundWorkflowInputSchema
	.pick({
		subscriptionNumber: true,
		cancellationBillingDate: true,
		cancellationEffectiveDate: true,
		refundDue: true,
	})
	.extend({ settlement: settlementSnapshotSchema.optional() });

export const handler = async (event: unknown) => {
	logger.resetContext();
	const input = parseStepInput(calculateRefundInputSchema, event);
	logger.mutableAddContext(input.subscriptionNumber);
	const zuoraClient = await ZuoraClient.create(stageFromEnvironment());
	return calculateReconciliation(
		input,
		await getRecentInvoiceSummary(
			zuoraClient,
			input.subscriptionNumber,
			dayjs(input.cancellationBillingDate),
		),
	);
};

export function calculateReconciliation(
	input: z.infer<typeof calculateRefundInputSchema>,
	summary: Awaited<ReturnType<typeof getRecentInvoiceSummary>>,
) {
	const basis = calculateRefundBasis(input, summary);
	if (input.refundDue) {
		return { refundBasis: basis };
	}
	if (input.settlement === undefined) {
		throw new PermanentError('Missing settlement results after backdating');
	}
	const plan = planSettledRefund(
		input.cancellationEffectiveDate,
		basis,
		input.settlement,
	);
	if (plan.refunds.length > 0) {
		throw new PermanentError(
			'Payment failure backdate would undo a paid period',
		);
	}
	return { invoiceIdsToBalance: plan.invoiceIds };
}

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
