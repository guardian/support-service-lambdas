import type { SubscriptionRule } from '../shared/subscriptionRule';

export const paymentFailureScope = `subscriptions_in_scope AS (
  SELECT subscription_name
  FROM latest_subscriptions
  WHERE status IN ('Active', 'Suspended')
),
report_invoices AS (
  SELECT invoice_id, due_on, balance
  FROM posted_positive_invoices
  WHERE due_on BETWEEN report_due_since AND report_as_of OR due_on IS NULL
)`;

export const subscriptionRules = [
	{
		id: 'payment-failure-cancellation-deadline',
		knownGapPredicate: "payment_method = 'Direct Debit'",
		violations: `
SELECT subscription_name
FROM subscription_payment_failures
WHERE days_in_payment_failure > 40`,
	},
] as const satisfies readonly SubscriptionRule[];
