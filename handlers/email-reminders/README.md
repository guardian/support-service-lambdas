# email-reminders

Works out which reminder or notice email, if any, each UK subscriber is due before or on the day their subscription bills.

Current status: work in progress. No emails are sent; the processor only logs what it would send.

## How it works

A step function, `email-reminders-STAGE`, runs daily at 03:00 UTC, a quiet period that avoids the bill run and payment run times.

```mermaid
flowchart TB
    schedule["EventBridge<br/>daily 03:00 UTC"] --> query
    subgraph sf["Step function email-reminders-STAGE"]
        query["Query lambda<br/>submit Zuora queries"] --> wait["Wait 30s"] --> fetch["Fetch lambda<br/>retried until the query completes"]
        fetch --> map["Distributed map<br/>one item per subscription and billing date"]
        map --> processor["Processor lambda"]
        map --> summarise["Summarise lambda<br/>count outcomes"]
    end
    query -- "AQuA query" --> zuora["Zuora"]
    fetch -- "results" --> s3[("S3<br/>date/executionName/subscriptions.json")]
    s3 --> map
    processor -- "GET subscription" --> zuora
    processor --> logs["CloudWatch logs<br/>EMAIL_REMINDER_OUTCOME"]
    summarise -- "summary.json" --> s3
```

1. The query lambda (`email-reminders-query-STAGE`) submits a Zuora AQuA job with a query for each billing date, for charges with that charged through date on active, auto-renewing subscriptions whose Sold To contact is in the UK. The billing dates are 14 days (annual charges only), 7 days and 0 days after the date being processed: today (London time) unless given in the input. The day 0 query also matches a processed through date of today, so it finds today's subscriptions whether or not the bill run has already billed them, which moves the charged through date on to the end of the new period.
2. The fetch lambda (`email-reminders-fetch-STAGE`) is retried every minute until the query completes. It then writes one item per subscription and billing date to S3, with its `billingDate` and `daysBefore`; the queries return a row per charge. If there are no subscriptions, the execution fails.
3. A distributed map runs the processor lambda (`email-reminders-processor-STAGE`) for each subscription, at most 10 at a time to limit Zuora requests. The processor fetches the subscription, checks that it is eligible and that a charge still bills on the date, works out which notice is due (see [Notices](#notices)), logs an `EMAIL_REMINDER_OUTCOME` line and returns the outcome.
4. The summarise lambda (`email-reminders-summarise-STAGE`) counts the outcomes from the map results for each `daysBefore` and writes them to `date/executionName/summary.json`. The summary is also the execution output in the Step Functions console. For each `daysBefore`:
   - `emails`: the emails that would be sent, by type
   - `notDue`: bills on the date, but no email is due, or only a discount or credit bills on it
   - `ineligible`: excluded, e.g. a product that is out of scope
   - `unsupported`: could not be classified, e.g. two current product rate plans or semi-annual billing, by reason
   - `chargeNotBilling`: no charge bills on the date any more
   - `failed`: the processor failed
5. Failed subscriptions don't stop the others, but they fail the execution afterwards. They are listed in the map's `FAILED` results file in S3, under `date/executionName/results/`.

Alarms (PROD only):

- The step function failed or timed out.
- `EMAIL_REMINDER_CHARGE_NOT_BILLING`: an eligible subscription changed between the query and being processed, so it may not have been evaluated.

Files in the bucket, the processor logs and the step function logs contain subscription and account numbers, so they are kept for 14 days.

## Notices

The anchor is the latest of when billing started, the last product or billing frequency switch (when the old product rate plan ends; this includes an ended introductory plan such as Guardian Weekly 6 for 6, even if it was never removed; replacing the rate plan without changing the product or frequency, e.g. a price migration, isn't a switch), and the end of the last offer, i.e. its first full-price payment. An offer only ends when no other discount carries on. Charges ending at the term end are treated as continuing, as the subscription renews then, even when the term end isn't a billing date (e.g. after a switch moves the billing day). So there is no notice on the day of a switch, and a switch to annual billing gets the annual notices from then on. An offer ending takes priority over a renewal reminder.

| Billing              | 14 days before                                               | 7 days before                                                                                | On the day                      |
| -------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ------------------------------- |
| Monthly or quarterly | -                                                            | `endOfOffer` when an offer ends, otherwise `renewalReminder` every 6 months after the anchor | `coolingOff` when an offer ends |
| Annual               | `endOfOffer` when an offer ends, otherwise `renewalReminder` | as 14 days before                                                                            | `coolingOff` at every renewal   |

## Re-running a day

Start an execution of `email-reminders-STAGE` in the Step Functions console with the date to process. Subscriptions billing 14, 7 and 0 days later are processed:

```json
{ "date": "2026-11-27" }
```

An invalid date, e.g. `2026-02-30`, fails the run rather than rolling over to another day. The schedule is only enabled in PROD, so this is also how to run it in CODE. Re-running a past date doesn't work, since the bill run has moved on its charged through dates; re-running today, including later in the day, finds the same subscriptions.

## Testing

Run `pnpm test` in this directory.

## References

- [Zuora AQuA API](https://developer.zuora.com/v1-api-reference/older-api/tag/AQuA/)
- [Zuora export ZOQL](https://knowledgecenter.zuora.com/Zuora_Platform/Query/Export_ZOQL)
- [Step Functions distributed map](https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html)
