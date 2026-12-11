import type { SubscriptionRule } from '../shared/subscriptionRule';

export const multipleSubscriptionsPerAccountRule = {
	id: 'multiple-subscriptions-per-account',
	policy: 'supportedException',
	check: 'notImplemented',
	expectation:
		'An account can have multiple subscriptions. Attribute invoice items to the correct subscription.',
} as const satisfies SubscriptionRule;
