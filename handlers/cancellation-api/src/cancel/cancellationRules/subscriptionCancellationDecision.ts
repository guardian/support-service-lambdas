import type { Dayjs } from 'dayjs';
import type { GuardianRatePlan } from '@modules/guardian-subscription/reprocessRatePlans/guardianRatePlanBuilder';
import type { SubscriptionAndAccount } from '@modules/routing/withMMAIdentityCheck';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import { getSubscription } from '@modules/zuora/subscription';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import {
	getRecentInvoiceSummary,
	type RecentInvoiceSummary,
} from '../cancellationDates';
import {
	type CancellationDecision,
	getCancellationDecision,
} from './cancellationCatalog';
import { getCoolingOffDate } from './coolingOff';
import { getSupporterPlusCoolingOffOptions } from './supporterPlus/coolingOff';

export async function getSubscriptionCancellationDecision(
	zuoraClient: ZuoraClient,
	{
		plan,
		subscriptionNumber,
		subscription,
		account,
		today,
		applyDmccaRules,
	}: SubscriptionAndAccount & {
		plan: GuardianRatePlan | undefined;
		subscriptionNumber: SubscriptionNumber;
		today: Dayjs;
		applyDmccaRules: boolean;
	},
): Promise<{
	decision: CancellationDecision;
	recentInvoices?: RecentInvoiceSummary;
}> {
	const decision = getCancellationDecision(
		plan,
		subscription.LastPlanAddedDate__c,
		today,
	);
	const coolingOffOptions =
		applyDmccaRules && plan?.productKey === 'SupporterPlus'
			? getSupporterPlusCoolingOffOptions(plan, decision, {
					subscription,
					account,
				})
			: undefined;
	if (coolingOffOptions === undefined) {
		return { decision };
	}

	const recentInvoices = await getRecentInvoiceSummary(
		zuoraClient,
		subscriptionNumber,
		today,
	);
	const effectiveDate = await getCoolingOffDate({
		...coolingOffOptions,
		today,
		summary: recentInvoices,
		getSubscriptionHistory: () =>
			getSubscription(zuoraClient, subscriptionNumber),
	});

	return {
		recentInvoices,
		decision:
			effectiveDate === undefined
				? decision
				: {
						...decision,
						customerOutcome: { type: 'immediate', willRefund: true },
						zuoraTiming: { type: 'backdate', effectiveDate },
					},
	};
}
