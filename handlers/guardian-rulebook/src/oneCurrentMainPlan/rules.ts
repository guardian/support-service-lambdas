import type { SubscriptionRule } from '../shared/subscriptionRule';

export const oneCurrentMainPlanRule = {
	id: 'one-current-main-plan',
	policy: 'expected',
	check: 'notImplemented',
	expectation:
		'An active subscription should have exactly one main plan in force. Historical and future plans do not count. Discount and credit plans can coexist with the main plan and do not count towards this limit.',
	violations: 'WHERE current_main_plan_count <> 1',
} as const satisfies SubscriptionRule;
