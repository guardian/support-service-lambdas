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
import { getOtherPositiveInvoiceIds } from '../latestInvoice';
import { PermanentError } from '../permanentError';
import {
	selectFailedPeriods,
	settlementSnapshotSchema,
} from '../reconciliationPlan';
import type { SubscriptionInvoiceItem } from '../subscriptionInvoiceItem';
import { deleteOrder, orderExists } from '../zuora/cancellationOrder';
import { getInvoiceServiceStartDate } from '../zuora/invoiceServiceStartDate';
import { generateAndPostNegativeInvoice } from '../zuora/negativeInvoice';
import { getSubscriptionCancellation } from '../zuora/subscriptionCancellation';
import { getSubscriptionInvoiceItems } from '../zuora/subscriptionInvoiceItems';
import { getUnpaidInvoiceIds } from '../zuora/unpaidInvoices';
import { parseStepInput } from './stepInput';

// TODO:delete comment - Zuora also uses this code for an invalid order number.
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
> & { unpaidInvoiceId: string };

export type BackdateCancellationOutput = {
	backdated: boolean;
	cancellationEffectiveDate: string;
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
	const items = await getSubscriptionInvoiceItems(
		zuoraClient,
		input.subscriptionNumber,
		today,
	);
	const failure = selectFailedPeriods(input.settlement);
	const unpaidInvoiceId = failure.invoiceIds.at(-1);
	if (unpaidInvoiceId === undefined) {
		throw new PermanentError('Missing unpaid invoices for backdate');
	}
	const { backdated, creditInvoiceId, cancellationEffectiveDate } =
		await backdateCancellation(
			zuoraClient,
			{ ...input, unpaidInvoiceId, failure },
			today,
			items,
		);
	return {
		backdated,
		negativeInvoiceId: creditInvoiceId,
		cancellationEffectiveDate,
		...(failure.failedPayment ?? {}),
	};
}

export async function backdateCancellation(
	zuoraClient: ZuoraClient,
	{
		subscriptionNumber,
		accountNumber,
		cancellationOrderNumber,
		unpaidInvoiceId,
		failure,
	}: BackdateCancellationInput & {
		failure?: Pick<
			ReturnType<typeof selectFailedPeriods>,
			'invoiceIds' | 'effectiveDate'
		>;
	},
	today: dayjs.Dayjs,
	invoiceItems?: SubscriptionInvoiceItem[],
): Promise<BackdateCancellationOutput> {
	// Backdating only clears the unpaid invoice, so leave a subscription that was already in arrears for manual handling
	const selected = new Set(failure?.invoiceIds ?? [unpaidInvoiceId]);
	const earlierUnpaidInvoiceIds = await getUnpaidInvoiceIds(
		zuoraClient,
		getOtherPositiveInvoiceIds(
			invoiceItems ??
				(await getSubscriptionInvoiceItems(
					zuoraClient,
					subscriptionNumber,
					today,
				)),
			unpaidInvoiceId,
		).filter((id) => !selected.has(id)),
	);
	if (earlierUnpaidInvoiceIds.length > 0) {
		throw new PermanentError(
			`Subscription ${subscriptionNumber} has other unpaid invoices ${earlierUnpaidInvoiceIds.join(', ')}, as well as ${unpaidInvoiceId}`,
		);
	}
	const unpaidPeriodStart =
		failure === undefined
			? await getInvoiceServiceStartDate(
					zuoraClient,
					subscriptionNumber,
					unpaidInvoiceId,
				)
			: dayjs(failure.effectiveDate);
	const cancellationOrderExists = await orderExists(
		zuoraClient,
		cancellationOrderNumber,
	);
	const { status, subscriptionEndDate } = await getSubscriptionCancellation(
		zuoraClient,
		subscriptionNumber,
	);
	const plan = planBackdate({
		cancellationOrderExists,
		subscriptionStatus: status,
		cancellationDate: subscriptionEndDate
			? dayjs(subscriptionEndDate)
			: undefined,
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
	const cancellationEffectiveDate =
		plan.action === 'none'
			? subscriptionEndDate
			: unpaidPeriodStart.format('YYYY-MM-DD');
	if (cancellationEffectiveDate == null) {
		throw new PermanentError('Missing confirmed cancellation date');
	}

	// runs even if no backdating was needed: if GenerateCancellationInvoice already
	// created the credit invoice, there is nothing left to bill and it is reused
	const creditInvoiceId = await generateAndPostNegativeInvoice(zuoraClient, {
		subscriptionNumber,
		targetDate: unpaidPeriodStart,
		today,
	});
	return {
		backdated: plan.backdated,
		creditInvoiceId,
		cancellationEffectiveDate,
	};
}
