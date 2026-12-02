import type { Dayjs } from 'dayjs';
import { getSinglePlanFlattenedSubscriptionOrThrow } from '@modules/guardian-subscription/getSinglePlanFlattenedSubscriptionOrThrow';
import { SubscriptionFilter } from '@modules/guardian-subscription/subscriptionFilter';
import type { ZuoraSubscription } from '@modules/zuora/types';
import type { CancellationServices } from '.';

export function getCancellationProduct(
	services: Pick<CancellationServices, 'subscriptionParser'>,
	subscription: ZuoraSubscription,
	today: Dayjs,
) {
	const guardianSubscription =
		services.subscriptionParser.toGuardianSubscription(subscription);
	const currentSubscription =
		SubscriptionFilter.activeNonEndedSubscriptionFilter(
			today,
		).filterSubscription(guardianSubscription);
	return getSinglePlanFlattenedSubscriptionOrThrow(currentSubscription).ratePlan
		.productKey;
}
