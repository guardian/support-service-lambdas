import dayjs, { type Dayjs } from 'dayjs';
import { distinct, getSingleOrThrow } from '@modules/arrayFunctions';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import {
	type AccountPaymentGateway,
	isDirectDebitPaymentMethod,
	paymentMethodFromGateway,
} from '@modules/zuora/paymentMethodFromGateway';
import type { RatePlanCharge } from '@modules/zuora/types';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getPositiveInvoices } from '../refund/latestInvoice';
import { getInvoiceServiceStartDate } from '../refund/zuora/invoiceServiceStartDate';
import { getSubscriptionInvoiceItems } from '../refund/zuora/subscriptionInvoiceItems';
import { getPostedInvoiceBalances } from '../refund/zuora/unpaidInvoices';
import type { WorkflowTrigger } from './startRefundWorkflow';

export type CancellationTiming = {
	effectiveDate: Dayjs;
	workflowTrigger?: WorkflowTrigger;
};

export async function getPaymentBasedCancellationTiming(
	zuoraClient: ZuoraClient,
	{
		subscriptionNumber,
		charges,
		gateway,
		now,
	}: {
		subscriptionNumber: SubscriptionNumber;
		charges: RatePlanCharge[];
		gateway: AccountPaymentGateway;
		now: Dayjs;
	},
): Promise<CancellationTiming & { inPaymentFailure: boolean }> {
	const summary = await getRecentInvoiceSummary(
		zuoraClient,
		subscriptionNumber,
		now,
	);
	const unpaidInvoiceId = getUnpaidInvoiceId(summary, subscriptionNumber);
	if (unpaidInvoiceId !== undefined) {
		return {
			effectiveDate: await getInvoiceServiceStartDate(
				zuoraClient,
				subscriptionNumber,
				unpaidInvoiceId,
			),
			inPaymentFailure: true,
			workflowTrigger: 'Backdate-PaymentFailure',
		};
	}

	const paidThroughTiming = {
		effectiveDate: getPaidPeriodEnd(charges, now),
		inPaymentFailure: false,
	};
	const { latestInvoice } = summary;
	if (
		latestInvoice === undefined ||
		!isDirectDebitPaymentMethod(paymentMethodFromGateway(gateway))
	) {
		return paidThroughTiming;
	}
	const invoiceAge = now.startOf('day').diff(latestInvoice.invoiceDate, 'day');
	return invoiceAge >= 0 && invoiceAge < 30
		? { ...paidThroughTiming, workflowTrigger: 'Check-DirectDebit' }
		: paidThroughTiming;
}

export function getPaidPeriodEnd(charges: RatePlanCharge[], now: Dayjs): Dayjs {
	const today = now.startOf('day');
	const dates = charges.map(({ chargedThroughDate }) => {
		if (chargedThroughDate === null) {
			throw new Error('Missing chargedThroughDate for current paid period');
		}
		return dayjs(chargedThroughDate).format('YYYY-MM-DD');
	});
	const date = dayjs(
		getSingleOrThrow(
			distinct(dates),
			(message) =>
				new Error(`Cannot determine a single chargedThroughDate: ${message}`),
		),
	);
	if (!date.isAfter(today) && now.isAfter(today.add(12, 'hour'))) {
		throw new Error('chargedThroughDate is stale after the bill-run deadline');
	}
	return date;
}

export async function getRecentInvoiceSummary(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	now: Dayjs,
) {
	const subscriptionInvoiceItems = await getSubscriptionInvoiceItems(
		zuoraClient,
		subscriptionNumber,
		now,
	);
	const positiveInvoices = getPositiveInvoices(subscriptionInvoiceItems);
	const posted = await getPostedInvoiceBalances(
		zuoraClient,
		positiveInvoices.map(({ invoiceId }) => invoiceId),
	);
	const postedById = new Map(
		posted.map(({ Id, Amount, Balance, InvoiceDate }) => [
			Id,
			{
				id: Id,
				amount: Amount,
				balance: Balance,
				invoiceDate: InvoiceDate,
			},
		]),
	);
	const [latest, previous] = positiveInvoices
		.filter(({ invoiceId }) => postedById.has(invoiceId))
		.sort((a, b) => b.chargeDate - a.chargeDate);
	return {
		subscriptionInvoiceItems,
		latestInvoice:
			latest === undefined ? undefined : postedById.get(latest.invoiceId),
		previousInvoice:
			previous === undefined ? undefined : postedById.get(previous.invoiceId),
	};
}

export async function findUnpaidInvoiceId(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	now: Dayjs,
): Promise<string | undefined> {
	const summary = await getRecentInvoiceSummary(
		zuoraClient,
		subscriptionNumber,
		now,
	);
	return getUnpaidInvoiceId(summary, subscriptionNumber);
}

function getUnpaidInvoiceId(
	{
		latestInvoice,
		previousInvoice,
	}: Awaited<ReturnType<typeof getRecentInvoiceSummary>>,
	subscriptionNumber: SubscriptionNumber,
): string | undefined {
	if (latestInvoice === undefined || latestInvoice.balance <= 0) {
		return undefined;
	}
	if (previousInvoice !== undefined && previousInvoice.balance > 0) {
		throw new Error(
			`Subscription ${subscriptionNumber} has multiple unpaid invoices: ${latestInvoice.id}, ${previousInvoice.id}`,
		);
	}
	return latestInvoice.id;
}
