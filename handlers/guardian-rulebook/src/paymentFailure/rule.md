# Zuora payment-failure deadline

**Expected:** Recover payment or complete cancellation within 40 calendar days
of the first unresolved invoice's original due date. Retries do not restart
the clock.

**Supported exceptions:** None. Direct Debit does not get a longer deadline.
The deadline does not authorise cancelling a genuinely pending debit.

**Known gap:** Overdue subscriptions attributed to Direct Debit in the report.
These are still violations. The classification describes the payment method,
not whether the debit is still pending or why the deadline was missed.

**Unknown gaps:** All other overdue cases are reported as other violations.
Investigate them rather than assuming they are supported exceptions.

**Checker coverage:** The report counts subscriptions still overdue. It does
not assess whether a completed recovery or cancellation was late.

See the [executable rule](rules.ts) and the
[generated SQL](../../querySnapshots/paymentFailure.sql).
