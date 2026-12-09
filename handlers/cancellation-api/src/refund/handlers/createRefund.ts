import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import {
	orderNumberSchema,
	subscriptionNumberSchema,
} from '@modules/zuora/identifiers';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { PermanentError } from '../permanentError';
import {
	planSettledRefund,
	reconciliationPlanSchema,
	refundBasisSchema,
	settlementSnapshotSchema,
} from '../reconciliationPlan';
import { getRefundKey } from '../refundKey';
import {
	getPaymentInvoiceIds,
	getPaymentRefundAmount,
} from '../zuora/invoicePayment';
import type { Refund } from '../zuora/refund';
import {
	createRefund as createZuoraRefund,
	getRefund,
	getRefundsByComment,
} from '../zuora/refund';
import { parseStepInput } from './stepInput';

export type CreateRefundOutput = {
	refundId: string;
};

const plannedRefundInputSchema = z.object({
	subscriptionNumber: subscriptionNumberSchema,
	cancellationOrderNumber: orderNumberSchema,
	reconciliationPlan: reconciliationPlanSchema,
});

const createRefundInputSchema = plannedRefundInputSchema
	.omit({ reconciliationPlan: true })
	.extend({
		cancellationEffectiveDate: z.iso.date(),
		refundBasis: refundBasisSchema,
		settlement: settlementSnapshotSchema,
	});

export const handler = async (event: unknown) => {
	logger.resetContext();
	const input = parseStepInput(createRefundInputSchema, event);
	logger.mutableAddContext(input.subscriptionNumber);
	const reconciliationPlan = planSettledRefund(
		input.cancellationEffectiveDate,
		input.refundBasis,
		input.settlement,
	);
	const zuoraClient = await ZuoraClient.create(stageFromEnvironment());
	return {
		...(await createPlannedRefunds(zuoraClient, {
			...input,
			reconciliationPlan,
		})),
		reconciliationPlan,
	};
};

export async function createPlannedRefunds(
	client: ZuoraClient,
	input: z.infer<typeof plannedRefundInputSchema>,
) {
	const { refunds } = input.reconciliationPlan;
	if (
		new Set(refunds.map(({ paymentId }) => paymentId)).size !== refunds.length
	) {
		throw new PermanentError('Payment shared by multiple refund invoices');
	}
	for (const { paymentId, invoiceId } of refunds) {
		await assertPaymentOnlyForInvoice(client, paymentId, invoiceId);
	}
	const refundIds = [];
	for (const { paymentId, invoiceId, amount } of refunds) {
		const { refundId } = await createRefund(client, {
			refundKey: `${getRefundKey(input)}-${paymentId}`,
			paymentId,
			invoiceId,
			refundAmount: amount,
		});
		refundIds.push(refundId);
	}
	return { refundIds };
}

/**
 * Refunds the payment, unless a refund with this refundKey as its comment already exists. Fails if the refund is still
 * Processing, so it is checked again on retry rather than created twice.
 */
export async function createRefund(
	zuoraClient: ZuoraClient,
	{
		refundKey,
		invoiceId,
		paymentId,
		refundAmount,
	}: {
		refundKey: string;
		invoiceId: string;
		paymentId: string;
		refundAmount: number;
	},
): Promise<CreateRefundOutput> {
	const existingRefunds = await getRefundsByComment(zuoraClient, refundKey);
	if (existingRefunds.length > 1) {
		throw new PermanentError(
			`Found ${existingRefunds.length} refunds with comment ${refundKey}, expected at most one`,
		);
	}
	const [existingRefund] = existingRefunds;
	let refund: Refund;
	if (existingRefund !== undefined) {
		logger.log(
			`Refund ${existingRefund.id} with comment ${refundKey} already exists, so not refunding again`,
			existingRefund,
		);
		// a refund we create always has the requested amount, but one found by comment may not, e.g. if made by hand
		if (existingRefund.amount !== refundAmount) {
			throw new PermanentError(
				`Refund ${existingRefund.id} is for ${existingRefund.amount}, expected ${refundAmount}`,
			);
		}
		refund = existingRefund;
	} else {
		await assertPaymentOnlyForInvoice(zuoraClient, paymentId, invoiceId);
		await assertPaymentNotRefunded(zuoraClient, paymentId);
		const refundId = await createZuoraRefund({
			zuoraClient,
			paymentId,
			amount: refundAmount,
			comment: refundKey,
		});
		refund = await getRefund(zuoraClient, refundId);
	}
	const refundId = refund.id;
	if (refund.status === 'Processing') {
		throw new Error(`Refund ${refundId} is still processing`);
	}
	if (refund.status !== 'Processed') {
		throw new PermanentError(
			`Refund ${refundId} has status ${refund.status}, expected Processed`,
		);
	}
	return { refundId };
}

/**
 * A refund is taken from the payment without saying which invoice it is for, so Zuora chooses. If the payment was
 * also applied to another invoice, for example one for another subscription collected in the same payment run, the
 * refund could reopen that invoice instead.
 */
async function assertPaymentOnlyForInvoice(
	zuoraClient: ZuoraClient,
	paymentId: string,
	invoiceId: string,
): Promise<void> {
	const invoiceIds = await getPaymentInvoiceIds(zuoraClient, paymentId);
	if (invoiceIds.some((id) => id !== invoiceId)) {
		throw new PermanentError(
			`Payment ${paymentId} was applied to invoices ${invoiceIds.join(', ')}, not just invoice ${invoiceId}`,
		);
	}
}

/**
 * We only ever refund a payment once, so if it has already been refunded, this refund was most likely created by an
 * earlier attempt that failed before returning. Failing stops a second refund if the comment search missed it.
 */
async function assertPaymentNotRefunded(
	zuoraClient: ZuoraClient,
	paymentId: string,
): Promise<void> {
	const refundAmount = await getPaymentRefundAmount(zuoraClient, paymentId);
	if (refundAmount !== 0) {
		throw new PermanentError(
			`Payment ${paymentId} has already had ${refundAmount} refunded`,
		);
	}
}
