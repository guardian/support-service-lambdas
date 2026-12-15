import dayjs from 'dayjs';
import type { CancellationRule } from '../cancellationCatalog';
import {
	coolingOffDecision,
	earliestCoolingOffBackdate,
} from '../coolingOff/digitalCoolingOff';
import { getAdjacentInvoicePairs } from '../coolingOff/getAdjacentInvoicePairs';
import { getAnnualRenewalDates } from '../coolingOff/getAnnualRenewalDates';
import { getDiscountExpiryDates } from '../coolingOff/getDiscountExpiryDates';
import { dmccaApplies } from '../dmccaApplies';

export const supporterPlus: CancellationRule<'SupporterPlus'> = async ({
	today,
	plan,
	subscription,
	account,
	applyDmccaRules,
	recentInvoices,
}) => {
	if (plan.productRatePlanKey === 'Discount') {
		// not sure what this Discount is for, but either way it's an error
		throw new Error('Cannot cancel a Supporter Plus discount rate plan');
	}
	const emailProductType = 'Supporter Plus';
	const eligibleForAdditionalCoolingOff =
		applyDmccaRules &&
		plan.productRatePlanKey !== 'OneYearStudent' &&
		dmccaApplies(account);
	const candidateDates = [
		subscription.LastPlanAddedDate__c,
		...(eligibleForAdditionalCoolingOff
			? [dayjs.utc(subscription.customerAcceptanceDate)]
			: []),
	];
	const earliestKnownDate = earliestCoolingOffBackdate(candidateDates, today);
	const alreadyBackdatingToContractStart = earliestKnownDate?.isSame(
		dayjs.utc(subscription.contractEffectiveDate),
		'day',
	);
	if (!eligibleForAdditionalCoolingOff || alreadyBackdatingToContractStart) {
		return {
			emailProductType,
			...coolingOffDecision(earliestKnownDate),
		};
	}

	// now we need the invoices to make the final decision
	const invoicePairs = getAdjacentInvoicePairs(
		await recentInvoices.get(),
		'Supporter Plus',
	);
	const effectiveDate = earliestCoolingOffBackdate(
		[
			...candidateDates,
			...getAnnualRenewalDates(invoicePairs),
			...getDiscountExpiryDates(invoicePairs),
		],
		today,
	);
	return { emailProductType, ...coolingOffDecision(effectiveDate) };
};
