import dayjs from 'dayjs';
import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import type { RefundAmount } from '../refundAmount';
import { calculateRefundAmount } from '../refundAmount';
import { getSubscriptionInvoiceItems } from '../zuora/subscriptionInvoiceItems';
import { parseStepInput } from './stepInput';

const calculateRefundInputSchema = z.object({
	subscriptionNumber: subscriptionNumberSchema,
	negativeInvoiceId: z.string().min(1),
});

type CalculateRefundInput = z.infer<typeof calculateRefundInputSchema>;

export const handler = async (event: unknown): Promise<RefundAmount> => {
	logger.resetContext();
	const input = parseStepInput(calculateRefundInputSchema, event);
	logger.mutableAddContext(input.subscriptionNumber);
	const zuoraClient = await ZuoraClient.create(stageFromEnvironment());
	return calculateRefund(zuoraClient, input, dayjs());
};

export async function calculateRefund(
	zuoraClient: ZuoraClient,
	{ subscriptionNumber, negativeInvoiceId }: CalculateRefundInput,
	today: dayjs.Dayjs,
): Promise<RefundAmount> {
	const invoiceItems = await getSubscriptionInvoiceItems(
		zuoraClient,
		subscriptionNumber,
		today,
	);
	const refund = calculateRefundAmount({ negativeInvoiceId, invoiceItems });
	logger.log('Calculated refund', refund);
	return refund;
}
