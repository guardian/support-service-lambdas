import type { SubscriptionRule } from '../shared/subscriptionRule';

export const discountsDoNotOverlapRule = {
	id: 'discounts-do-not-overlap',
	policy: 'expected',
	check: 'notImplemented',
	expectation:
		'A subscription can have several discounts over its lifetime, but at most one can be in force at a time. One discount can end on the day the next begins. Do not count credits as discounts.',
	violations: 'WHERE current_discount_count > 1',
} as const satisfies SubscriptionRule;
