-- Generated from src/paymentFailure/query.ts.
-- Run pnpm generate-sql from the handler directory to regenerate.
-- If you have BigQuery access, you can paste this file into the
-- query editor in the console and run it to see the results.

DECLARE report_as_of DATE DEFAULT CURRENT_DATE('Europe/London');
DECLARE report_due_since DATE DEFAULT DATE_SUB(report_as_of, INTERVAL 13 MONTH);

WITH
sub AS (
  SELECT id, name, status, is_latest_version
  FROM `datatech-fivetran.zuora.subscription`
  WHERE NOT _fivetran_deleted
),
plan AS (
  SELECT subscription_id, product_id, amendment_type
  FROM `datatech-fivetran.zuora.rate_plan`
  WHERE NOT _fivetran_deleted
),
product AS (
  SELECT id, name
  FROM `datatech-fivetran.zuora.product`
  WHERE NOT _fivetran_deleted
),
invoice AS (
  SELECT id, due_date, balance, status, amount
  FROM `datatech-fivetran.zuora.invoice`
  WHERE NOT _fivetran_deleted
),
item AS (
  SELECT invoice_id, subscription_id
  FROM `datatech-fivetran.zuora.invoice_item`
  WHERE NOT _fivetran_deleted
),
payment_attempt AS (
  SELECT invoice_id, payment_id, created_date
  FROM `datatech-fivetran.zuora.invoice_payment`
  WHERE NOT _fivetran_deleted
),
payment AS (
  SELECT id, status, gateway_state, payment_method_id
  FROM `datatech-fivetran.zuora.payment`
  WHERE NOT _fivetran_deleted
),
payment_method AS (
  SELECT id, type
  FROM `datatech-fivetran.zuora.payment_method`
  WHERE NOT _fivetran_deleted
),
latest_subscriptions AS (
  SELECT DISTINCT name AS subscription_name, status
  FROM sub
  WHERE is_latest_version
),
posted_positive_invoices AS (
  SELECT id AS invoice_id, CAST(due_date AS DATE) AS due_on, balance
  FROM invoice
  WHERE status = 'Posted' AND amount > 0
),
subscriptions_in_scope AS (
  SELECT subscription_name
  FROM latest_subscriptions
  WHERE status IN ('Active', 'Suspended')
),
report_invoices AS (
  SELECT invoice_id, due_on, balance
  FROM posted_positive_invoices
  WHERE due_on BETWEEN report_due_since AND report_as_of OR due_on IS NULL
),
subscription_products AS (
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
),
invoice_owners AS (
  SELECT DISTINCT item.invoice_id, sub.name AS subscription_name
  FROM item
  JOIN report_invoices inv ON inv.invoice_id = item.invoice_id
  JOIN sub ON sub.id = item.subscription_id
),
invoice_owner_counts AS (
  SELECT invoice_id, COUNT(*) AS owner_count
  FROM invoice_owners
  GROUP BY invoice_id
),

ranked_invoice_payment_attempts AS (
  SELECT ip.invoice_id, ip.payment_id,
    ROW_NUMBER() OVER (
      PARTITION BY ip.invoice_id ORDER BY ip.created_date DESC, ip.payment_id DESC
    ) AS attempt_rank
  FROM payment_attempt ip
  JOIN report_invoices inv ON inv.invoice_id = ip.invoice_id
),
observed_zuora_payment_states AS (
  SELECT
    ip.invoice_id,
    CASE
      WHEN pm.type = 'BankTransfer' THEN 'Direct Debit'
      WHEN pm.type IN ('CreditCard', 'CreditCardReferenceTransaction') THEN 'Card'
      WHEN pm.type = 'PayPal' THEN 'PayPal'
      ELSE 'Unknown payment method'
    END AS payment_method,
    CASE
      WHEN p.status = 'Error' THEN 'failed'
      WHEN p.status = 'Processing' THEN 'pending'
      WHEN p.status = 'Processed' AND pm.type = 'BankTransfer' THEN
        CASE p.gateway_state
          WHEN 'Submitted' THEN 'pending'
          WHEN 'Settled' THEN 'settled'
          WHEN 'FailedToSettle' THEN 'failed'
          ELSE 'unknown'
        END
      WHEN p.status = 'Processed'
        AND pm.type IN ('CreditCard', 'CreditCardReferenceTransaction', 'PayPal') THEN 'settled'
      ELSE 'unknown'
    END AS payment_state
  FROM ranked_invoice_payment_attempts ip
  LEFT JOIN payment p ON p.id = ip.payment_id
  LEFT JOIN payment_method pm ON pm.id = p.payment_method_id
  WHERE ip.attempt_rank = 1
),
invoice_outcomes AS (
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
),
overdue_subscriptions AS (
SELECT subscription_name
FROM subscription_payment_failures
WHERE days_in_payment_failure > 40
),
report_subscriptions AS (
  SELECT
    failures.product_name,
    failures.payment_method,
    failures.days_in_payment_failure IS NOT NULL AS unresolved,
    CASE
      WHEN overdue.subscription_name IS NULL THEN NULL
      WHEN payment_method = 'Direct Debit' THEN 'known_gap'
      ELSE 'other_violation'
    END AS violation_type,
    failures.has_coverage_gap
  FROM subscription_payment_failures failures
  LEFT JOIN overdue_subscriptions overdue USING (subscription_name)
),
report_rows AS (
  SELECT
    'overall' AS breakdown,
    'All subscriptions' AS category,
    COUNT(*) AS subscriptions_in_scope,
    COUNTIF(unresolved) AS subscriptions_unresolved,
    COUNTIF(violation_type IS NOT NULL) AS subscriptions_overdue,
    COUNTIF(violation_type = 'known_gap') AS subscriptions_overdue_known_gap,
    COUNTIF(violation_type = 'other_violation') AS subscriptions_overdue_other_violation,
    COUNTIF(has_coverage_gap) AS subscriptions_with_coverage_gaps
  FROM report_subscriptions
  UNION ALL
  SELECT 'product', product_name, COUNT(*),
    COUNTIF(unresolved), COUNTIF(violation_type IS NOT NULL) AS subscriptions_overdue,
    COUNTIF(violation_type = 'known_gap') AS subscriptions_overdue_known_gap,
    COUNTIF(violation_type = 'other_violation') AS subscriptions_overdue_other_violation, COUNTIF(has_coverage_gap)
  FROM report_subscriptions
  GROUP BY product_name
  UNION ALL
  SELECT 'payment_method', payment_method, CAST(NULL AS INT64),
    COUNT(*), COUNTIF(violation_type IS NOT NULL) AS subscriptions_overdue,
    COUNTIF(violation_type = 'known_gap') AS subscriptions_overdue_known_gap,
    COUNTIF(violation_type = 'other_violation') AS subscriptions_overdue_other_violation, CAST(NULL AS INT64)
  FROM report_subscriptions
  WHERE unresolved
  GROUP BY payment_method
)
SELECT
  report_as_of AS as_of_date,
  report_due_since AS invoice_due_since,
  report_rows.*
FROM report_rows
ORDER BY breakdown, subscriptions_overdue DESC, category
