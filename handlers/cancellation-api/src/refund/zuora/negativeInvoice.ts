import type { Dayjs } from 'dayjs';
import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import { getSubscription } from '@modules/zuora/subscription';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getCancellationInvoiceId } from '../latestInvoice';
import {
	generateInvoice,
	getInvoiceStatus,
	postInvoice,
} from './invoiceGeneration';
import { assertInvoicesOnlyForSubscription } from './singleSubscriptionInvoices';
import { getSubscriptionInvoiceItems } from './subscriptionInvoiceItems';

/**
 * Cancellations don't run billing, so this generates and posts the negative (or £0) invoice for a cancellation effective
 * on or before targetDate. A re-run has nothing left to bill, so in both cases it is the subscription's latest invoice.
 */
export async function generateAndPostNegativeInvoice(
	zuoraClient: ZuoraClient,
	{
		subscriptionNumber,
		targetDate,
		today,
	}: {
		subscriptionNumber: SubscriptionNumber;
		targetDate: Dayjs;
		today: Dayjs;
	},
): Promise<string> {
	const { accountId } = await getSubscription(
		zuoraClient,
		subscriptionNumber,
		z.object({ accountId: z.string() }),
	);
	const generatedInvoiceId = await generateInvoice(zuoraClient, {
		accountId,
		// in case the accounting period for the target date has closed
		invoiceDate: today,
		targetDate,
	});
	const subscriptionInvoiceItems = await getSubscriptionInvoiceItems(
		zuoraClient,
		subscriptionNumber,
		today,
	);
	if (
		generatedInvoiceId !== undefined &&
		!subscriptionInvoiceItems.some(
			({ InvoiceId }) => InvoiceId === generatedInvoiceId,
		)
	) {
		// This can be retried, a re-run finds nothing to bill and picks up the invoice once it's visible
		throw new Error(
			`Generated invoice ${generatedInvoiceId} isn't in the subscription's invoice items yet`,
		);
	}
	const negativeInvoiceId = getCancellationInvoiceId(subscriptionInvoiceItems);
	logger.log(
		generatedInvoiceId === undefined
			? `Nothing to bill, using the latest invoice ${negativeInvoiceId}`
			: `Generated negative invoice ${generatedInvoiceId}`,
	);
	if (
		generatedInvoiceId !== undefined &&
		generatedInvoiceId !== negativeInvoiceId
	) {
		throw new Error(
			`Generated invoice ${generatedInvoiceId} is not the latest invoice ${negativeInvoiceId}`,
		);
	}
	if ((await getInvoiceStatus(zuoraClient, negativeInvoiceId)) === 'Draft') {
		// Invoices are generated for the whole account, so this one may include another subscription's charges. Leave it
		// unposted so those charges don't become collectible
		await assertInvoicesOnlyForSubscription(
			zuoraClient,
			[negativeInvoiceId],
			subscriptionInvoiceItems,
		);
		await postInvoice(zuoraClient, negativeInvoiceId);
	}
	return negativeInvoiceId;
}
