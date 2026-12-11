import { observedZuoraPaymentStates } from './paymentStates';

export const zuoraFacts = `latest_subscriptions AS (
  SELECT DISTINCT name AS subscription_name, status
  FROM sub
  WHERE is_latest_version
),
posted_positive_invoices AS (
  SELECT id AS invoice_id, CAST(due_date AS DATE) AS due_on, balance
  FROM invoice
  WHERE status = 'Posted' AND amount > 0
)`;

const subscriptionProducts = `subscription_products AS (
  SELECT
    sub.name AS subscription_name,
    CASE COUNT(DISTINCT product.name)
      WHEN 0 THEN 'Unknown product'
      WHEN 1 THEN MIN(product.name)
      ELSE 'Multiple products'
    END AS product_name
  FROM sub
  JOIN subscriptions_in_scope scoped ON scoped.subscription_name = sub.name
  LEFT JOIN plan ON plan.subscription_id = sub.id
    AND COALESCE(plan.amendment_type, '') <> 'RemoveProduct'
  LEFT JOIN product ON product.id = plan.product_id
    AND product.name NOT IN ('Discounts', 'Promotions')
  WHERE sub.is_latest_version
  GROUP BY sub.name
)`;

const invoiceOwnership = `invoice_owners AS (
  SELECT DISTINCT item.invoice_id, sub.name AS subscription_name
  FROM item
  JOIN report_invoices inv ON inv.invoice_id = item.invoice_id
  JOIN sub ON sub.id = item.subscription_id
),
invoice_owner_counts AS (
  SELECT invoice_id, COUNT(*) AS owner_count
  FROM invoice_owners
  GROUP BY invoice_id
)`;

const paymentFailureAge = `invoice_outcomes AS (
  SELECT
    owners.subscription_name,
    inv.invoice_id,
    inv.due_on,
    CASE WHEN p.invoice_id IS NULL THEN 'No payment record' ELSE p.payment_method END
      AS payment_method,
    CASE
      WHEN p.payment_state = 'pending'
        OR (inv.balance > 0 AND (p.invoice_id IS NULL OR p.payment_state = 'failed'))
        THEN CASE
          WHEN inv.due_on IS NULL OR counts.owner_count <> 1 THEN 'not_assessed'
          ELSE 'unresolved'
        END
      WHEN inv.balance IS NULL OR inv.balance > 0 OR p.payment_state = 'unknown' THEN 'not_assessed'
      ELSE 'resolved'
    END AS outcome
  FROM invoice_owners owners
  JOIN subscriptions_in_scope USING (subscription_name)
  JOIN report_invoices inv ON inv.invoice_id = owners.invoice_id
  JOIN invoice_owner_counts counts ON counts.invoice_id = owners.invoice_id
  LEFT JOIN observed_zuora_payment_states p ON p.invoice_id = inv.invoice_id
),
ranked_unresolved_invoices AS (
  SELECT subscription_name, due_on, payment_method,
    ROW_NUMBER() OVER (
      PARTITION BY subscription_name ORDER BY due_on, invoice_id
    ) AS unresolved_rank
  FROM invoice_outcomes
  WHERE outcome = 'unresolved'
),
invoice_coverage AS (
  SELECT subscription_name, COUNTIF(outcome = 'not_assessed') > 0 AS has_coverage_gap
  FROM invoice_outcomes
  GROUP BY subscription_name
),
subscription_payment_failures AS (
  SELECT
    scoped.subscription_name,
    COALESCE(products.product_name, 'Unknown product') AS product_name,
    oldest.payment_method,
    DATE_DIFF(report_as_of, oldest.due_on, DAY) AS days_in_payment_failure,
    COALESCE(coverage.has_coverage_gap, FALSE) AS has_coverage_gap
  FROM subscriptions_in_scope scoped
  LEFT JOIN subscription_products products ON products.subscription_name = scoped.subscription_name
  LEFT JOIN ranked_unresolved_invoices oldest
    ON oldest.subscription_name = scoped.subscription_name AND oldest.unresolved_rank = 1
  LEFT JOIN invoice_coverage coverage ON coverage.subscription_name = scoped.subscription_name
)`;

export const paymentFailureFacts = [
	subscriptionProducts,
	invoiceOwnership,
	observedZuoraPaymentStates,
	paymentFailureAge,
].join(',\n');
