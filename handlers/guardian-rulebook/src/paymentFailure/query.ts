import { zuoraSources } from '../shared/zuoraSources';
import { paymentFailureFacts, zuoraFacts } from './facts';
import { paymentFailureScope, subscriptionRules } from './rules';

const [paymentFailureRule] = subscriptionRules;
const overdueCounts = `COUNTIF(violation_type IS NOT NULL) AS subscriptions_overdue,
    COUNTIF(violation_type = 'known_gap') AS subscriptions_overdue_known_gap,
    COUNTIF(violation_type = 'other_violation') AS subscriptions_overdue_other_violation`;

export const paymentFailureReportSql = `DECLARE report_as_of DATE DEFAULT CURRENT_DATE('Europe/London');
DECLARE report_due_since DATE DEFAULT DATE_SUB(report_as_of, INTERVAL 13 MONTH);

WITH
${zuoraSources},
${zuoraFacts},
${paymentFailureScope},
${paymentFailureFacts.trim()},
overdue_subscriptions AS (
${paymentFailureRule.violations.trim()}
),
report_subscriptions AS (
  SELECT
    failures.product_name,
    failures.payment_method,
    failures.days_in_payment_failure IS NOT NULL AS unresolved,
    CASE
      WHEN overdue.subscription_name IS NULL THEN NULL
      WHEN ${paymentFailureRule.knownGap.predicate} THEN 'known_gap'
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
    ${overdueCounts},
    COUNTIF(has_coverage_gap) AS subscriptions_with_coverage_gaps
  FROM report_subscriptions
  UNION ALL
  SELECT 'product', product_name, COUNT(*),
    COUNTIF(unresolved), ${overdueCounts}, COUNTIF(has_coverage_gap)
  FROM report_subscriptions
  GROUP BY product_name
  UNION ALL
  SELECT 'payment_method', payment_method, CAST(NULL AS INT64),
    COUNT(*), ${overdueCounts}, CAST(NULL AS INT64)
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
`;
