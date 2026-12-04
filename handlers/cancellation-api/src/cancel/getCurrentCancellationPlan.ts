import type { Dayjs } from 'dayjs';
import { getSinglePlanFlattenedSubscriptionOrThrow } from '@modules/guardian-subscription/getSinglePlanFlattenedSubscriptionOrThrow';
import { SubscriptionFilter } from '@modules/guardian-subscription/subscriptionFilter';
import type { ZuoraSubscription } from '@modules/zuora/types';
import type { CancellationServices } from '.';

export function getCurrentCancellationPlan(
	services: Pick<CancellationServices, 'subscriptionParser'>,
	subscription: ZuoraSubscription,
	today: Dayjs,
) {
	const guardianSubscription =
		services.subscriptionParser.toGuardianSubscription(subscription, {
			dropRatePlansWithoutCharges: true,
		});
	const current = SubscriptionFilter.activeCurrentSubscriptionFilter(
		today.startOf('day'),
	).filterSubscription(guardianSubscription);
	if (current.ratePlans.length === 0) {
		if (current.productsNotInCatalog.length > 0) {
			throw new Error(
				'Subscription has current charges but no recognised main product',
			);
		}
		// in a free trial or pre-delivery period
		return undefined;
	}
	return getSinglePlanFlattenedSubscriptionOrThrow(current).ratePlan;
}
