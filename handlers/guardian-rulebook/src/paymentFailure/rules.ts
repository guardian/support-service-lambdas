import type { EnabledSubscriptionRule } from '../shared/subscriptionRule';

const deadlineDays = 40;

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
		policy: 'expected',
		check: 'enabled',
		expectation: `Recover payment or complete cancellation within ${deadlineDays} calendar days of the first unresolved invoice's original due date. Retries do not restart the clock.`,
		coverage:
			'The checker finds subscriptions still overdue. It does not assess whether a completed recovery or cancellation was late.',
		knownGap: {
			predicate: "payment_method = 'Direct Debit'",
			description:
				'Overdue Direct Debit cases are a known gap, not a supported exception. The payment method does not tell us whether the debit is still pending, and the deadline does not authorise cancelling a pending debit.',
		},
		violations: `
SELECT subscription_name
FROM subscription_payment_failures
WHERE days_in_payment_failure > ${deadlineDays}`,
	},
] as const satisfies readonly EnabledSubscriptionRule[];
