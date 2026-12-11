import type { SubscriptionRule } from '../shared/subscriptionRule';

export const invoiceBalancesCanClearWithoutPaymentRule = {
	id: 'invoice-balances-can-clear-without-payment',
	policy: 'proposed',
	check: 'notImplemented',
	expectation:
		'Document when credits and adjustments can clear an invoice without cash payment. Do not assume one invoice maps to one subscription or payment.',
} as const satisfies SubscriptionRule;
