import type { SubscriptionRule } from '../shared/subscriptionRule';

export const noActiveZonedGuardianWeeklyRule = {
	id: 'no-active-zoned-guardian-weekly',
	policy: 'proposed',
	check: 'notImplemented',
	expectation:
		'No active Guardian Weekly subscriptions have a current Zone A, B or C plan. Catalogue availability is not evidence of active subscriptions.',
} as const satisfies SubscriptionRule;
