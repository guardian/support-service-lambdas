import dayjs from 'dayjs';
import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import { ZuoraError } from '@modules/zuora/errors/zuoraError';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { buildCancellationOrderRequest } from '@modules/zuora/orders/cancelSubscription';
import { executeOrderRequest } from '@modules/zuora/orders/orderRequests';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { planBackdate } from '../backdate';
import { getPositiveInvoices } from '../latestInvoice';
import { PermanentError } from '../permanentError';
import {
	selectFailedPeriods,
	settlementSnapshotSchema,
} from '../reconciliationPlan';
import { deleteOrder, orderExists } from '../zuora/cancellationOrder';
import { generateAndPostNegativeInvoice } from '../zuora/negativeInvoice';
import { getSubscriptionCancellation } from '../zuora/subscriptionCancellation';
import { getSubscriptionInvoiceItems } from '../zuora/subscriptionInvoiceItems';
import { getUnpaidInvoiceIds } from '../zuora/unpaidInvoices';
import { parseStepInput } from './stepInput';

// Zuora uses this code for an invalid order number and can't delete due to being billed.
const invoicedOrderDeletionErrorCode = '50000020';

const completedOrderResponseSchema = z.object({
	status: z.literal('Completed'),
});

const backdateCancellationInputSchema = z.object({
	subscriptionNumber: subscriptionNumberSchema,
	accountNumber: z.string().min(1),
	cancellationOrderNumber: z.string().min(1),
	settlement: settlementSnapshotSchema,
});

type BackdateCancellationInput = Omit<
	z.infer<typeof backdateCancellationInputSchema>,
	'settlement'
> &
	ReturnType<typeof selectFailedPeriods>;

export type BackdateCancellationOutput = {
	backdated: boolean;
	// credits the unpaid invoice
	creditInvoiceId: string;
};

/**
 * Returns the credit invoice as negativeInvoiceId, as it takes the cancellation invoice's place in the rest of the
 * workflow.
 */
export const handler = async (event: unknown) => {
	logger.resetContext();
	const input = parseStepInput(backdateCancellationInputSchema, event);
	logger.mutableAddContext(input.subscriptionNumber);
	return backdateFailedPayments(
		await ZuoraClient.create(stageFromEnvironment()),
		input,
		dayjs(),
	);
};

export async function backdateFailedPayments(
	zuoraClient: ZuoraClient,
	input: z.infer<typeof backdateCancellationInputSchema>,
	today: dayjs.Dayjs,
) {
	const failure = selectFailedPeriods(input.settlement);
	const { backdated, creditInvoiceId } = await backdateCancellation(
		zuoraClient,
		{ ...input, ...failure },
		today,
	);
	return {
		backdated,
		negativeInvoiceId: creditInvoiceId,
		invoiceIdsToBalance: failure.invoiceIds,
	};
}

export async function backdateCancellation(
	zuoraClient: ZuoraClient,
	{
		subscriptionNumber,
		accountNumber,
		cancellationOrderNumber,
		invoiceIds,
		effectiveDate,
	}: BackdateCancellationInput,
	today: dayjs.Dayjs,
): Promise<BackdateCancellationOutput> {
	const selected = new Set(invoiceIds);
	const invoiceItems = await getSubscriptionInvoiceItems(
		zuoraClient,
		subscriptionNumber,
		today,
	);
	const earlierUnpaidInvoiceIds = await getUnpaidInvoiceIds(
		zuoraClient,
		getPositiveInvoices(invoiceItems)
			.map(({ invoiceId }) => invoiceId)
			.filter((id) => !selected.has(id)),
	);
	if (earlierUnpaidInvoiceIds.length > 0) {
		throw new PermanentError(
			`Subscription ${subscriptionNumber} has other unpaid invoices ${earlierUnpaidInvoiceIds.join(', ')}, as well as ${invoiceIds.join(', ')}`,
		);
	}
	const unpaidPeriodStart = dayjs(effectiveDate);
	const cancellationOrderExists = await orderExists(
		zuoraClient,
		cancellationOrderNumber,
	);
	const { status, subscriptionEndDate } = await getSubscriptionCancellation(
		zuoraClient,
		subscriptionNumber,
	);
	const cancellationDate = subscriptionEndDate
		? dayjs(subscriptionEndDate)
		: undefined;
	const plan = planBackdate({
		cancellationOrderExists,
		subscriptionStatus: status,
		cancellationDate,
		unpaidPeriodStart,
	});
	logger.log('Backdate plan', {
		plan,
		cancellationOrderExists,
		status,
		subscriptionEndDate,
		unpaidPeriodStart: unpaidPeriodStart.format('YYYY-MM-DD'),
	});

	if (plan.action === 'deleteAndRecancel') {
		try {
			await deleteOrder(zuoraClient, cancellationOrderNumber);
		} catch (error) {
			if (
				error instanceof ZuoraError &&
				error.zuoraErrorDetails.some(
					({ code }) => code === invoicedOrderDeletionErrorCode,
				) &&
				(await orderExists(zuoraClient, cancellationOrderNumber))
			) {
				throw new PermanentError(
					'Cannot backdate an already billed cancellation',
					{
						cause: error,
					},
				);
			}
			throw error;
		}
	}
	if (plan.action !== 'none') {
		await executeOrderRequest(
			zuoraClient,
			buildCancellationOrderRequest({
				accountNumber,
				subscriptionNumber,
				orderDate: today,
				cancellationEffectiveDate: unpaidPeriodStart,
				runBilling: false,
			}),
			completedOrderResponseSchema,
		);
	}
	// runs even if no backdating was needed: if GenerateCancellationInvoice already
	// created the credit invoice, there is nothing left to bill and it is reused
	const result = await generateAndPostNegativeInvoice(zuoraClient, {
		subscriptionNumber,
		targetDate: unpaidPeriodStart,
		today,
		cancellationEffectiveDate:
			plan.action === 'none' && cancellationDate !== undefined
				? cancellationDate.format('YYYY-MM-DD')
				: effectiveDate,
	});
	if (result.type === 'nothingToRefund') {
		throw new PermanentError(
			`No cancellation credit found for unpaid invoices ${invoiceIds.join(', ')}`,
		);
	}
	return {
		backdated: plan.backdated,
		creditInvoiceId: result.invoiceId,
	};
}
