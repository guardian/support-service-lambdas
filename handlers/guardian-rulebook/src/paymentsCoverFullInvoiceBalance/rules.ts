import type { SubscriptionRule } from '../shared/subscriptionRule';

export const paymentsCoverFullInvoiceBalanceRule = {
	id: 'payments-cover-full-invoice-balance',
	policy: 'expected',
	check: 'notImplemented',
	expectation:
		'A settled payment should clear the outstanding invoice balance it was taken for. A settled partial payment is not recovery.',
} as const satisfies SubscriptionRule;
