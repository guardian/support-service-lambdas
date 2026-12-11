import type { SubscriptionRule } from '../shared/subscriptionRule';

export const directDebitSettlementTimingRule = {
	id: 'direct-debit-settlement-timing',
	policy: 'proposed',
	check: 'notImplemented',
	expectation:
		'Document expected time from submission to settlement or failure. An invoice balance of zero is not evidence that a pending Direct Debit settled.',
} as const satisfies SubscriptionRule;
