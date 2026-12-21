import type { SubscriptionRule } from '../shared/subscriptionRule';

export const dueDatesOnOrdinaryPositiveInvoicesRule = {
	id: 'due-dates-on-ordinary-positive-invoices',
	policy: 'proposed',
	check: 'notImplemented',
	expectation:
		'Ordinary positive invoices are due on the invoice date and cover service starting that day. Assess credits and zero-value invoices separately.',
} as const satisfies SubscriptionRule;
