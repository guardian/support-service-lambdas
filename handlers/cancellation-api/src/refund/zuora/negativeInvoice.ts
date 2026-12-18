import dayjs, { type Dayjs } from 'dayjs';
import { z } from 'zod';
import { maxBy } from '@modules/arrayFunctions';
import { logger } from '@modules/logger/logger';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import { getSubscription } from '@modules/zuora/subscription';
import { zuoraDateFormat } from '@modules/zuora/utils';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { fromPence } from '../money';
import { PermanentError } from '../permanentError';
import { groupByInvoice, invoiceTotalPence } from '../refundAmount';
import type { SubscriptionInvoiceItem } from '../subscriptionInvoiceItem';
import {
	generateInvoice,
	getInvoiceStatus,
	postInvoice,
} from './invoiceGeneration';
import { assertInvoicesOnlyForSubscription } from './singleSubscriptionInvoices';
import { getSubscriptionInvoiceItems } from './subscriptionInvoiceItems';

type GenerateInvoiceInput = {
	subscriptionNumber: SubscriptionNumber;
	targetDate: Dayjs;
	today: Dayjs;
	cancellationEffectiveDate: Dayjs;
};

type GenerateInvoiceResult =
	| { type: 'credit'; invoiceId: string }
	| { type: 'nothingToRefund' };

/**
 * Cancellation orders don't run billing, so this generates and posts the negative (or £0)
 * cancellation invoice. If billing generates nothing, reuse an existing credit on retry or report
 * nothing to refund if no billed service is affected.
 */
export async function generateAndPostNegativeInvoice(
	zuoraClient: ZuoraClient,
	{
		subscriptionNumber,
		targetDate,
		today,
		cancellationEffectiveDate,
	}: GenerateInvoiceInput,
): Promise<GenerateInvoiceResult> {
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
	const negativeInvoiceId = selectCancellationCredit(
		subscriptionInvoiceItems,
		generatedInvoiceId,
		targetDate,
		cancellationEffectiveDate,
	);
	if (negativeInvoiceId === undefined) {
		logger.log('Nothing to bill and no affected billed service to refund');
		return { type: 'nothingToRefund' };
	}
	logger.log(
		generatedInvoiceId === undefined
			? `Nothing to bill, using the latest invoice ${negativeInvoiceId}`
			: `Generated negative invoice ${generatedInvoiceId}`,
	);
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
	return { type: 'credit', invoiceId: negativeInvoiceId };
}

function selectCancellationCredit(
	items: SubscriptionInvoiceItem[],
	generatedInvoiceId: string | undefined,
	billingDate: Dayjs,
	effectiveDate: Dayjs,
): string | undefined {
	if (
		generatedInvoiceId !== undefined &&
		!items.some(({ InvoiceId }) => InvoiceId === generatedInvoiceId)
	) {
		// This can be retried, a re-run finds nothing to bill and picks up the invoice once it's visible
		throw new Error(
			`Generated invoice ${generatedInvoiceId} isn't in the subscription's invoice items yet`,
		);
	}
	const effectiveDay = effectiveDate.utc(true).startOf('day');
	const latest = maxBy(groupByInvoice(items), ({ chargeDate }) => chargeDate);
	if (latest !== undefined) {
		const total = invoiceTotalPence(latest);
		if (generatedInvoiceId !== undefined) {
			if (total > 0) {
				throw new PermanentError(
					`Latest invoice ${latest.invoiceId} is not a cancellation credit, its total is ${fromPence(total)}`,
				);
			}
			if (generatedInvoiceId !== latest.invoiceId) {
				throw new Error(
					`Generated invoice ${generatedInvoiceId} is not the latest invoice ${latest.invoiceId}`,
				);
			}
			return latest.invoiceId;
		}

		// make sure we didn't pick up an unrelated invoice by checking it has charges for the correct period
		if (
			total <= 0 &&
			!dayjs(latest.chargeDate).isBefore(billingDate, 'day') &&
			latest.items.some(
				({ ServiceStartDate, ServiceEndDate }) =>
					!ServiceEndDate.isBefore(ServiceStartDate) &&
					!ServiceEndDate.isBefore(effectiveDay),
			)
		) {
			return latest.invoiceId;
		}
	}
	if (
		items.some(
			({ ChargeAmount, TaxAmount, ServiceStartDate, ServiceEndDate }) =>
				(ChargeAmount > 0 || TaxAmount > 0) &&
				(!ServiceEndDate.isBefore(effectiveDay) ||
					ServiceEndDate.isBefore(ServiceStartDate)),
		)
	) {
		throw new PermanentError(
			`No cancellation credit found for billed service on or after ${zuoraDateFormat(effectiveDay)}`,
		);
	}
	return undefined;
}
