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
	if (
		!applyDmccaRules ||
		plan.productRatePlanKey === 'OneYearStudent' ||
		!dmccaApplies(account)
	) {
		return {
			...digitalCoolingOffDecision(
				earliestCoolingOffBackdate([subscription.LastPlanAddedDate__c], today),
			),
			emailProductType,
		};
	}

	const customerAcceptanceDate = dayjs.utc(subscription.customerAcceptanceDate);
	const candidateDates = [
		subscription.LastPlanAddedDate__c,
		customerAcceptanceDate,
	];
	const earliestKnownDate = earliestCoolingOffBackdate(candidateDates, today);
	if (
		earliestKnownDate !== undefined &&
		!earliestKnownDate.isAfter(customerAcceptanceDate, 'day')
	) {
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
