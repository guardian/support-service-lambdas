import dayjs, { type Dayjs } from 'dayjs';
import { minBy } from '@modules/arrayFunctions';
import { isWithinCoolingOff } from '@modules/cancellations/coolingOff';
import type { Lazy } from '@modules/lazy';
import type { TermType } from '@modules/product-catalog/productCatalog';
import type { ZuoraAccount, ZuoraSubscription } from '@modules/zuora/types';
import type { RecentInvoiceSummary } from '../../getRecentInvoiceSummary';
import { paidPeriodCancellationReason } from '../../paymentBasedCancellationTiming';
import type { CancellationDecision } from '../cancellationCatalog';
import { dmccaApplies } from '../dmccaApplies';
import { getAdjacentInvoicePairs } from './getAdjacentInvoicePairs';
import { getAnnualRenewalDates } from './getAnnualRenewalDates';
import { getDiscountExpiryDates } from './getDiscountExpiryDates';

function isWithinCoolingOffWindow(windowStart: Dayjs, today: Dayjs) {
	return (
		!windowStart.isAfter(today, 'day') && isWithinCoolingOff(windowStart, today)
	);
}

export function earliestCoolingOffBackdate(
	dates: ReadonlyArray<Dayjs | null | undefined>,
	today: Dayjs,
) {
	return minBy(
		dates.filter(
			(date): date is Dayjs =>
				date != null && isWithinCoolingOffWindow(date, today),
		),
		(date) => Date.parse(date.format('YYYY-MM-DD')),
	);
}

export async function getDigitalCoolingOffBackdate({
	today,
	plan,
	subscription,
	account,
	applyDmccaRules,
	recentInvoices,
}: {
	today: Dayjs;
	plan: { productRatePlan: { termType: TermType } };
	subscription: Pick<
		ZuoraSubscription,
		'LastPlanAddedDate__c' | 'customerAcceptanceDate'
	>;
	account: ZuoraAccount;
	applyDmccaRules: boolean;
	recentInvoices: Lazy<RecentInvoiceSummary>;
}): Promise<Dayjs | undefined> {
	const lastPlanAddedDate = subscription.LastPlanAddedDate__c;
	if (!applyDmccaRules || !dmccaApplies(account)) {
		return earliestCoolingOffBackdate([lastPlanAddedDate], today);
	}

	const customerAcceptanceDate = dayjs.utc(subscription.customerAcceptanceDate);
	const candidateDates = [lastPlanAddedDate, customerAcceptanceDate];
	const earliestKnownDate = earliestCoolingOffBackdate(candidateDates, today);
	if (
		plan.productRatePlan.termType === 'FixedTerm' ||
		(earliestKnownDate !== undefined &&
			!earliestKnownDate.isAfter(customerAcceptanceDate, 'day'))
	) {
		return earliestKnownDate;
	}

	const pairs = getAdjacentInvoicePairs(await recentInvoices.get());
	return earliestCoolingOffBackdate(
		[
			...candidateDates,
			...getAnnualRenewalDates(pairs),
			...getDiscountExpiryDates(pairs),
		],
		today,
	);
}

export function coolingOffDecision(
	effectiveDate: Dayjs | undefined,
): Pick<CancellationDecision, 'customerOutcome' | 'zuoraTiming'> {
	return effectiveDate === undefined
		? {
				customerOutcome: {
					type: 'scheduled',
					reason: paidPeriodCancellationReason,
				},
				zuoraTiming: { type: 'paymentFailureSensitive' },
			}
		: {
				customerOutcome: {
					type: 'immediate',
					willRefund: true,
					reason:
						'Your cancellation is within the cooling-off period, so a refund is planned.',
				},
				zuoraTiming: { type: 'backdate', effectiveDate },
			};
}
