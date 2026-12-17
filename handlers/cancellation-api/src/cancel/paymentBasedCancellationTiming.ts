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
import { hasPositiveInvoiceAmount } from '../refund/money';
import { getInvoiceServiceStartDate } from '../refund/zuora/invoiceServiceStartDate';
import type { RecentInvoiceSummary } from './getRecentInvoiceSummary';
import type { WorkflowTrigger } from './startRefundWorkflow';

export type CancellationTiming = {
	effectiveDate: Dayjs;
	workflowTrigger?: WorkflowTrigger;
};

export const paidPeriodCancellationReason =
	'Your subscription continues until the end of your paid period. No refund is planned.';

export function getUnpaidCancellationOutcome() {
	return {
		type: 'immediate',
		willRefund: false,
		reason:
			"A recent payment is still unpaid. Your cancellation takes effect today, and we won't retry that payment. No refund is planned.",
	} as const;
}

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
		recentInvoices: RecentInvoiceSummary;
	},
): Promise<CancellationTiming & { inPaymentFailure: boolean }> {
	const unpaidInvoiceId = findUnpaidInvoiceId(recentInvoices, now);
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
	const latestInvoice = recentInvoices.postedInvoices.find(
		hasPositiveInvoiceAmount,
	);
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

export function findUnpaidInvoiceId(
	{ postedInvoices }: RecentInvoiceSummary,
	now: Dayjs,
) {
	const unpaid = consecutiveFailures(
		postedInvoices
			.filter(hasPositiveInvoiceAmount)
			.filter(({ invoiceDate }) => isInSettlementWindow(invoiceDate, now)),
		({ balance }) => balance > 0,
	);
	if (unpaid === undefined) {
		throw new Error(
			'Cannot safely backdate: unpaid invoices are not consecutive from the latest',
		);
	}
	return unpaid.at(-1)?.id;
}
