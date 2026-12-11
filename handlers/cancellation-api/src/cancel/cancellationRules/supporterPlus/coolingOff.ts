import dayjs from 'dayjs';
import type { GuardianRatePlan } from '@modules/guardian-subscription/reprocessRatePlans/guardianRatePlanBuilder';
import type { SubscriptionAndAccount } from '@modules/routing/withMMAIdentityCheck';
import { billingPeriodMonths } from '@modules/zuora/discountPeriods';
import type { CancellationDecision } from '../cancellationCatalog';
import { type CoolingOffOptions, hasUKBillingOrDelivery } from '../coolingOff';

export function getSupporterPlusCoolingOffOptions(
	plan: GuardianRatePlan<'SupporterPlus'>,
	decision: CancellationDecision,
	{ subscription, account }: SubscriptionAndAccount,
): CoolingOffOptions | undefined {
	if (
		plan.productRatePlanKey === 'OneYearStudent' ||
		!hasUKBillingOrDelivery(account)
	) {
		return undefined;
	}

	const existingDate =
		decision.zuoraTiming.type === 'backdate'
			? decision.zuoraTiming.effectiveDate
			: undefined;
	if (
		existingDate?.isSame(dayjs.utc(subscription.contractEffectiveDate), 'day')
	) {
		return undefined;
	}

	const periodMonths = billingPeriodMonths[plan.productRatePlan.billingPeriod];
	if (periodMonths === undefined) {
		return undefined;
	}

	return {
		existingDate,
		checkAnnualRenewal: periodMonths === 12 && subscription.autoRenew === true,
		ratePlanId: plan.id,
		periodMonths,
		matchesProduct: (productName) => productName === 'Supporter Plus',
	};
}
