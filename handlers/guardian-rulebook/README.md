# Guardian Rulebook

The Guardian Rulebook records what developers and agents can assume about
how Guardian uses the systems it integrates with, which exceptions to handle,
and what to investigate.

## Implemented rules

| Rule | Guardian expectation | References |
| --- | --- | --- |
| Zuora payment-failure deadline | Recover payment or complete cancellation within 40 calendar days. | [Rule definition](src/paymentFailure/rules.ts) · [SQL snapshot](querySnapshots/paymentFailure.sql) |

## Documented-only rules

These definitions have `check: 'notImplemented'` and do not run in the
checker. An expectation describes what should hold; a `violations` sketch,
when present, describes what would break it. A proposed rule is not an
established assumption.

| Rule | Policy |
| --- | --- |
| [Payments cover the full invoice balance](src/paymentsCoverFullInvoiceBalance/rules.ts) | Expected |
| [Forward-dated cancellation](src/forwardDatedCancellation/rules.ts) | Supported exception |
| [One current main plan](src/oneCurrentMainPlan/rules.ts) | Expected |
| [Discounts do not overlap](src/discountsDoNotOverlap/rules.ts) | Expected |
| [Main-plan charges agree on the paid-through date](src/mainPlanChargesAgreeOnPaidThroughDate/rules.ts) | Expected, with a known S+ gap |
| [Multiple subscriptions per account](src/multipleSubscriptionsPerAccount/rules.ts) | Supported exception |
| [No active zoned Guardian Weekly](src/noActiveZonedGuardianWeekly/rules.ts) | Proposed |
| [No active Guardian Weekly 6-for-6](src/noActiveGuardianWeeklySixForSix/rules.ts) | Proposed |
| [Due dates on ordinary positive invoices](src/dueDatesOnOrdinaryPositiveInvoices/rules.ts) | Proposed |
| [Invoice balances can clear without payment](src/invoiceBalancesCanClearWithoutPayment/rules.ts) | Proposed |
| [Direct Debit settlement timing](src/directDebitSettlementTiming/rules.ts) | Proposed |

## Daily checker Lambda

The Lambda validates the rule against aggregate BigQuery data and publishes
JSON and HTML to a private S3 bucket owned by the PROD stack. It runs daily
in PROD and fails if its BigQuery configuration is missing. The CODE stack
references the same bucket but does not write to it or query PROD Fivetran.

## How to

### 1. Validate the rule with real data

No Lambda deployment is needed. CODE data is not representative; an authorised
developer runs the query in the PROD BigQuery console:

1. Paste the whole [generated SQL snapshot](querySnapshots/paymentFailure.sql),
   including the `DECLARE` lines. It defaults to today in `Europe/London`
   and a 13-month invoice lookback. Changing the dates won't reconstruct
   historical payment status from the current Fivetran data.
2. Run it and check the result to make sure it hasn't returned any PII or sensitive data.
3. If necessary, paste the PII free results back into the agent. Agents do not run the live query.

### 2. Read the latest published report

With authorised PROD report access, download
`s3://gu-guardian-rulebook/PROD/reports/latest.html` and open it in a browser.
Once deployed, the dedicated `membership-guardian-rulebook-read` Janus
grant can list and read the `PROD/reports/` prefix only.
Check the report date for staleness and compare the generation timestamp if
you use both HTML and JSON. The page shows the counts, slot-hours,
estimated compute cost, and copyable SQL with the dates pinned. The BigQuery
link requires separate warehouse access.

The same bucket has `PROD/reports/latest.json` and 90 days of dated reports
under `PROD/reports/history/`. Counts have no minimum size. The publisher groups
unrecognised category labels under `Other` instead of exposing
free text. Get data-owner approval before sharing aggregates with AI.

### 3. Change the query and test locally

Start at [`src/paymentFailure/query.ts`](src/paymentFailure/query.ts). Edit
the TypeScript, not the SQL snapshot: its name comes from the source folder
and its header names the generating file.

```sh
cd handlers/guardian-rulebook
pnpm generate-sql
pnpm package
pnpm cdk:test
```

These checks build the handler and verify snapshot sync, publication filters,
usage reporting, and the CODE and PROD stacks. They do not execute the SQL
against BigQuery. No live credentials are needed.

## References

- [Zuora API reference](https://developer.zuora.com/v1-api-reference/)
- [BigQuery pricing models and cost controls](https://docs.cloud.google.com/bigquery/docs/best-practices-costs)
