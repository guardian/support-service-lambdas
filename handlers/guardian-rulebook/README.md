# Guardian Rulebook

The Guardian Rulebook records what developers and agents can assume about
how Guardian uses the systems it integrates with, which exceptions to handle,
and what to investigate.

## Rules

| Rule | Guardian expectation | References |
| --- | --- | --- |
| Zuora payment-failure deadline | Recover payment or complete cancellation within 40 calendar days of the first unresolved invoice's original due date. Retries do not restart the clock. | [Rule definition](src/paymentFailure/rule.md) · [SQL snapshot](querySnapshots/paymentFailure.sql) |

## Daily checker Lambda

The Lambda validates that rule against aggregate BigQuery data and publishes
JSON and HTML to private S3. The publisher and warehouse are PROD-only. The
daily schedule is disabled for the initial rollout. CODE must not access
PROD Fivetran data.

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
`s3://gu-guardian-rulebook/reports/latest.html` and open it in a browser.
Check the report date for staleness. The page shows the counts, slot-hours,
estimated compute cost, and copyable SQL with the dates pinned. The BigQuery
link requires separate warehouse access.

The same bucket has `reports/latest.json` and 90 days of dated reports under
`reports/history/`. Counts have no minimum size. The publisher groups
unrecognised category labels under `Other (combined)` instead of exposing
free text. Get data-owner approval before sharing aggregates with AI. Any
new developer reader grant belongs in a separate IAM PR.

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
usage reporting, and the PROD-only stack. No live credentials are needed.

## References

- [Zuora API reference](https://developer.zuora.com/v1-api-reference/)
- [BigQuery pricing models and cost controls](https://docs.cloud.google.com/bigquery/docs/best-practices-costs)
