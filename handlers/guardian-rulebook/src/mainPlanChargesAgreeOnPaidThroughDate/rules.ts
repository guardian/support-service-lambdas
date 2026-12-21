import type { SubscriptionRule } from '../shared/subscriptionRule';

export const mainPlanChargesAgreeOnPaidThroughDateRule = {
	id: 'main-plan-charges-agree-on-paid-through-date',
	policy: 'expected',
	check: 'notImplemented',
	expectation:
		'Across products, once the current period has been billed, all current main-plan charges should have the same chargedThroughDate. Exclude discounts and credits.',
	violations: 'WHERE distinct_current_main_plan_paid_through_date_count > 1',
	knownGap: {
		description:
			'Some Supporter Plus main-plan charges have different paid-through dates. These are violations to fix, not supported exceptions; do not pick a date and proceed.',
	},
} as const satisfies SubscriptionRule;
