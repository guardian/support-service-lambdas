import type { SubscriptionRule } from '../shared/subscriptionRule';

export const noActiveGuardianWeeklySixForSixRule = {
	id: 'no-active-guardian-weekly-six-for-six',
	policy: 'proposed',
	check: 'notImplemented',
	expectation:
		'No active Guardian Weekly subscriptions have a current 6-for-6 introductory plan. Do not count introductory plans that have ended.',
} as const satisfies SubscriptionRule;
