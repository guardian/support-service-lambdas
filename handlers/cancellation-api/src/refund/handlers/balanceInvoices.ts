import dayjs from 'dayjs';
import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import {
	orderNumberSchema,
	subscriptionNumberSchema,
} from '@modules/zuora/identifiers';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { reconciliationPlanSchema } from '../reconciliationPlan';
import { getRefundKey } from '../refundKey';
import { assertInvoicesOnlyForSubscription } from '../zuora/singleSubscriptionInvoices';
import { getSubscriptionInvoiceItems } from '../zuora/subscriptionInvoiceItems';
import { zeroInvoices } from '../zuora/zeroInvoices';
import { parseStepInput } from './stepInput';

const balanceInvoicesInputSchema = z.object({
	subscriptionNumber: subscriptionNumberSchema,
	cancellationOrderNumber: orderNumberSchema,
	reconciliationPlan: reconciliationPlanSchema,
	// the cancellation invoice, or the credit invoice after backdating
	negativeInvoiceId: z.string().min(1),
});

type BalanceInvoicesInput = z.infer<typeof balanceInvoicesInputSchema>;

/**
 * Brings the paid and negative invoice balances to zero. A retry only makes the adjustments that are still needed.
 */
export const handler = async (
	event: unknown,
): Promise<Record<string, never>> => {
	logger.resetContext();
	const input = parseStepInput(balanceInvoicesInputSchema, event);
	logger.mutableAddContext(input.subscriptionNumber);
	const zuoraClient = await ZuoraClient.create(stageFromEnvironment());
	await balanceInvoices(zuoraClient, input, dayjs());
	return {};
};

export async function balanceInvoices(
	zuoraClient: ZuoraClient,
	input: BalanceInvoicesInput,
	today: dayjs.Dayjs,
): Promise<void> {
	const { reconciliationPlan, negativeInvoiceId } = input;
	const invoiceIds = [...reconciliationPlan.invoiceIds, negativeInvoiceId];
	const subscriptionInvoiceItems = await getSubscriptionInvoiceItems(
		zuoraClient,
		input.subscriptionNumber,
		today,
	);
	await assertInvoicesOnlyForSubscription(
		zuoraClient,
		invoiceIds,
		subscriptionInvoiceItems,
	);
	await zeroInvoices({
		zuoraClient,
		invoiceIds,
		adjustmentDate: today,
		comment: getRefundKey(input),
	});
}
