import type { SubscriptionRule } from '../shared/subscriptionRule';

export const forwardDatedCancellationRule = {
	id: 'forward-dated-cancellation',
	policy: 'supportedException',
	check: 'notImplemented',
	expectation:
		'An authorised cancellation can take effect in the future. Zuora can show Cancelled while service and payments are still due.',
} as const satisfies SubscriptionRule;
