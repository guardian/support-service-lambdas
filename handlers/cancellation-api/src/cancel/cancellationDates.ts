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
import {
	consecutiveFailures,
	isInSettlementWindow,
} from '../refund/consecutiveFailures';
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
		recentInvoices,
	}: {
		subscriptionNumber: SubscriptionNumber;
		charges: RatePlanCharge[];
		gateway: AccountPaymentGateway;
		now: Dayjs;
		recentInvoices?: RecentInvoiceSummary;
	},
): Promise<CancellationTiming & { inPaymentFailure: boolean }> {
	const summary =
		recentInvoices ??
		(await getRecentInvoiceSummary(zuoraClient, subscriptionNumber, now));
	const unpaidInvoiceId = oldestUnpaidInvoiceId(summary.postedInvoices, now);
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
	const [latestInvoice] = summary.postedInvoices;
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
	const postedInvoices = positiveInvoices
		.toSorted((a, b) => b.chargeDate - a.chargeDate)
		.flatMap(({ invoiceId }) => {
			const invoice = postedById.get(invoiceId);
			return invoice === undefined ? [] : [invoice];
		});
	return {
		subscriptionInvoiceItems,
		postedInvoices,
	};
}

export async function findUnpaidInvoiceId(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	now: Dayjs,
	recentInvoices?: RecentInvoiceSummary,
) {
	const summary =
		recentInvoices ??
		(await getRecentInvoiceSummary(zuoraClient, subscriptionNumber, now));
	return oldestUnpaidInvoiceId(summary.postedInvoices, now);
}

export type RecentInvoiceSummary = Awaited<
	ReturnType<typeof getRecentInvoiceSummary>
>;

function oldestUnpaidInvoiceId(
	postedInvoices: RecentInvoiceSummary['postedInvoices'],
	now: Dayjs,
) {
	const unpaid = consecutiveFailures(
		postedInvoices.filter(({ invoiceDate }) =>
			isInSettlementWindow(invoiceDate, now),
		),
		({ balance }) => balance > 0,
	);
	if (unpaid === undefined) {
		throw new Error(
			'Cannot safely backdate: unpaid invoices are not consecutive from the latest',
		);
	}
	return unpaid.at(-1)?.id;
}
