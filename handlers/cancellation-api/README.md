# Cancellation API handler

## Overview

This handler contains

1. a Subscription cancellation API inside `src/cancel/`, and
2. a state machine for refunding in `src/refund`

### 1. Cancellation API

**WIP:** preview loads the current subscription segment and account from
Zuora, checks ownership when an identity ID is supplied, and makes no changes.
Recurring Contributions and subscriptions with no current plan preview as
immediate/no-refund. Supporter Plus preview applies the existing cooling-off
rule: eligible cancellations are immediate with a planned refund; otherwise
access ends on the shared paid-through date unless the latest invoice is unpaid.
Already-cancelled subscriptions and recognised products
that preview doesn't support return 400.

Preview and execute support recurring Digital Plus and Guardian Ad-Lite on
Zuora. With the flag omitted or `false`, the initial refund window uses
`LastPlanAddedDate__c` and requires a current plan. If the date is missing,
normal cancellation timing applies. With opt-in, eligible Digital Plus
can still qualify from customer acceptance or billed events. An unbilled
trial with no current plan cancels immediately without a refund.

Preview and execute also support recurring Guardian Weekly Domestic and ROW,
Home Delivery, National Delivery, Paper Voucher, and Subscription Card.
Legacy Weekly zones and fixed-term gifts are not supported. Before
fulfilment, an unbilled subscription with no current plan
cancels immediately without a refund. With a current plan, initial cooling-off
from the customer acceptance date through day 14 inclusive means immediate
cancellation with a refund, with `applyDmccaRules` omitted or `false`. Outside
that window, cancellation follows the paid-through date or the shared
payment-failure backdate without an automatic cash refund.
Manage Frontend continues to handle Guardian Weekly credit escalation.
**The API does not check for outstanding paper credits and can cancel even
when they exist.** Keep those cases with Customer Service at frontend cutover.

Execute supports Recurring Contributions, Supporter Plus, recurring Digital
Plus, Guardian Ad-Lite, supported recurring print products, and subscriptions
with no current plan. It sends
confirmation emails and cancellation events after cancelling in Zuora. Eligible initial
cooling-off cancellations backdate to the recorded qualifying date. Outside
cooling-off, a payment-failure backdate can cancel immediately without a
refund; a paid cancellation is scheduled for the shared paid-through date.
The current plan's charges must agree on that date when using the fallback.
A missing date, conflicting dates, or a date at or before today after the
noon bill-run deadline is an error.
Do not connect real customer journeys yet.

`immediate` means access ends today (entitlement updates usually propagate within
a day); `scheduled` includes the future `accessEndDate`.
Both successful responses include a `reason` string explaining the outcome in
plain English. Display it as text rather than branching on its value. It is
separate from the cancel request's `reason`, which is the customer's explanation
for cancelling.

Keep product-specific cancellation decisions in one catalogue rule per
product under [`src/cancel/cancellationRules`](src/cancel/cancellationRules).
Each rule keeps the default `customerOutcome` separate from `zuoraTiming`.
Zuora can cancel today, use a product-rule backdate, or use the paid-through
date unless there is payment failure. Shared code reads invoices and decides
whether to start the workflow.

| Operation                | Path                                                       |
| ------------------------ | ---------------------------------------------------------- |
| Preview                  | `/subscriptions/{subscriptionNumber}/preview-cancellation` |
| Execute                  | `/subscriptions/{subscriptionNumber}/cancel`               |
| Generated OpenAPI        | `/openapi.json`                                            |
| Interactive API explorer | `/explorer`                                                |

Preview and execute accept an optional `applyDmccaRules` boolean in the JSON
body. Send the same value to both endpoints. An explicit opt-in for an
unsupported current product returns 400. With no current plan, cancellation
is immediate without a refund, regardless of the flag.

During rollout, `true` enables the additional first-payment, offer-expiry,
and annual-renewal rules for eligible Supporter Plus and Digital Plus
subscriptions. The caller is responsible for the new-contract cutoff.
Offer expiry and annual renewal look for positive plan charges before
discounts or credits, so a fully discounted bill can count but a credit-only
invoice cannot.

Print does not support additional windows for discount expiry or annual renewal,
so opting in still returns 400 for a current print plan.
Existing digital acquisition and switch rules are not gated.

The explorer and OpenAPI contract are public. API Gateway validates API keys for
operations; the app validates the request shape. When `x-identity-id` is supplied,
preview verifies ownership; omission is reserved for trusted CSR/admin callers.
This relies on upstream authentication and header handling, not on header
absence as authentication. Local requests do not need an API Gateway key.

The CODE explorer remembers authentication in browser local storage. Persistence
is disabled in PROD and when the stage is unspecified. Stored credentials are
not encrypted; this does not persist request parameter values.

### Local development and testing

Run these commands from the handler root (`handlers/cancellation-api`).

```sh
# Requires Janus credentials for shared Zuora secrets and the Zuora catalogue.
pnpm local
# Open http://localhost:8787/explorer

curl -X POST http://localhost:8787/subscriptions/A-S12345678/preview-cancellation \
  -H 'Content-Type: application/json' -H 'x-identity-id: 123456789' -d '{}'

pnpm test
pnpm type-check
pnpm fix-formatting
pnpm lint --fix
pnpm cdk:test
```

When deployed, base URLs are
https://cancellation-api-code.support.guardianapis.com and
https://cancellation-api.support.guardianapis.com. The explorer and API calls
use the same origin, including when accessed through an API Gateway stage URL.

### RC cancellation integration tests

See the [integration test guide](test/integration/README.md) for Janus Local Dev
credentials, local runs, optional deployment to CODE, and the six scenarios.
Both modes mutate real CODE data and send emails/events; these are not isolated
local tests.

OpenAPI and the interactive explorer are generated from the schemas; there is no
separate YAML contract to maintain.

### Built-in explorer

Run the local server above and open [localhost:8787/explorer](http://localhost:8787/explorer),
or open the [deployed CODE explorer](https://cancellation-api-code.support.guardianapis.com/explorer).
For CODE, enter its API Gateway key in the authentication control; local requests
do not need a key.

### Hoppscotch Desktop

1. Install and open [Hoppscotch Desktop](https://docs.hoppscotch.io/documentation/clients/desktop/overview).
2. Use **Collections > Import > OpenAPI** to
   [import](https://docs.hoppscotch.io/documentation/features/importer) the
   [CODE contract](https://cancellation-api-code.support.guardianapis.com/openapi.json).
3. Create and select a CODE environment with `baseUrl` set to
   `https://cancellation-api-code.support.guardianapis.com` and a **secret** `apiKey`
   variable. Set imported request URLs to use `<<baseUrl>>` explicitly: our
   specification declares a relative server URL. For local requests, use
   `http://localhost:8787` and omit API-key authentication.
4. For CODE, configure API-key authentication as header `x-api-key` with value `<<apiKey>>`.
   Go ahead and create and save requests as you wish.

## 2. Refund workflow

A Step Functions state machine, `cancellation-api-refund-{stage}`, that settles
the money after a subscription has been cancelled. After a confirmed RC,
S+, D+, Ad-Lite or supported print order, execute starts it for a payment-failure
backdate or if the latest
posted positive invoice is less than 30 days old and the account's current
gateway indicates Direct Debit. S+, D+, Ad-Lite and supported print products
also start it when a cooling-off refund is due. If unpaid invoices aren't
consecutive from the latest, the API returns an error before cancelling. The
API does not look up payments to decide whether to start the workflow; the
workflow checks actual settlement.

The API constructs the state machine ARN from the stage and AWS caller
account, resolved once on the first workflow start. Local integration tests
stub the start; deployed CODE runs use the real workflow.

Input (see `src/refund/refundWorkflowInput.ts`):

```json
{
	"subscriptionNumber": "A-S00123456",
	"accountNumber": "A00123456",
	"cancellationOrderNumber": "O-00123456",
	"cancellationBillingDate": "2026-11-23",
	"cancellationEffectiveDate": "2026-11-16",
	"refundDue": true
}
```

1. If a refund is due, generate and post the cancellation credit. A £0
   refund still proceeds to settlement.
2. Check posted invoices linked to the subscription whose invoice-wide amount is
   positive, in the 40-day window ending on the request date, plus newer invoices.
   Verify ownership before
   disabling invoice AutoPay. If any payment is pending, wait 24 hours and
   check again. If a cancellation credit
   is present, verify its ownership too and select the affected invoice IDs
   by effective date from the same invoice history.
3. After settlement, the workflow checks if a refund is due before considering
   backdating. `CreateRefund` requires the invoice IDs selected after the
   credit ownership check and refunds successful payments on those invoices.
   An earlier failure
   that would change the confirmed date, or a selected invoice outside the
   settlement checks, requires manual recovery.
   With no refund due, backdate and bill only for a clear run of failed
   invoices starting with the latest. Pass those unpaid invoice IDs directly
   to balancing. An earlier failure followed by a paid
   period, or a billed order that cannot be moved, requires manual recovery.
4. Pass only the selected invoice IDs to balancing, which verifies invoice
   ownership and clears the balances on those invoices and their credit.
   Refund retries recognise completed refunds by order and payment. Send the
   failed-payment email when the cancellation moved earlier, even if there
   is no payment record. Use the newest selected invoice for the Zuora
   product name.

- Every step is safe to re-run: each Lambda checks Zuora for its own completed work first. Zuora idempotency keys aren't
  used because they expire after 24 hours and cache failures.
- Errors are retried with backoff for about a day, to ride out a Zuora or AWS outage. A `PermanentError` (one that
  retrying can't fix) fails the execution straight away.
- The workflow fails rather than change anything shared with another subscription: an invoice that includes another
  subscription's charges, or a payment that was also applied to another invoice. These need handling by hand.
- An execution still waiting for a payment to settle after 14 days times out.

Any failure raises the [alarm](#alarms). Find the execution in the Step Functions console: its error says which step
failed and why. Once the cause is fixed, redrive the execution to resume from the failed step.

See [#3942](https://github.com/guardian/support-service-lambdas/issues/3942)
and [#4016](https://github.com/guardian/support-service-lambdas/issues/4016)
for the detailed rules.

### Flow diagram

```mermaid
%%{init: {"flowchart": {"nodeSpacing": 15, "rankSpacing": 20, "padding": 4}, "themeVariables": {"fontSize": "11px"}}}%%
flowchart TD
    start(["Start"]) --> due{"Refund due?"}
    due -->|"yes"| gen["GenerateCancellationInvoice"]
    gen --> check["CheckPaymentSettlement"]
    due -->|"no"| check
    check --> status{"Payment?"}
    status -->|"Pending"| wait["Wait 24h"]
    wait --> check
    status -->|"Not pending, refund due"| refund["CreateRefund"]
    status -->|"Settled, no refund due"| done(["Succeed"])
    refund --> balance
    status -->|"Failed, no refund due"| backdate["BackdateCancellation"]
    check -->|"Unsafe"| error(["PermanentError"])
    backdate --> balance
    balance --> failed{"Backdated after a failed payment?"}
    failed -->|"yes"| email["SendPaymentFailedEmail"]
    failed -->|"no"| done
    email --> done

    classDef task fill:#0d47a1,stroke:#002171,color:#ffffff,font-weight:bold
    classDef terminal fill:#1b5e20,stroke:#003300,color:#ffffff,font-weight:bold
    classDef decision fill:#e65100,stroke:#ac1900,color:#ffffff,font-weight:bold
    class gen,check,refund,balance,wait,backdate,email task
    class start,done,error terminal
    class due,status,failed decision
```

### Testing the workflow

```sh
pnpm --filter cancellation-api test
# against Zuora CODE: backdateCancellationIntegration, negativeInvoiceIntegration, paymentFailedEmailDataIntegration
STAGE=CODE AWS_PROFILE=membership pnpm --filter cancellation-api it-test <pattern>
pnpm --filter cancellation-api cdk:test
```

To run the whole workflow in CODE, cancel a CODE subscription in Zuora, then start an execution of
`cancellation-api-refund-CODE` from the Step Functions console with the input above, using the cancellation order
number from the subscription's order history.

## Alarms

Alarms go to Lifecycle via alarms-handler.

| Alarm                   | Raised when                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| Cancellation API errors | the API returns a 5xx                                                                             |
| Refund workflow failed  | an execution fails, times out or is aborted: a customer not refunded, or a failed DD not acted on |

## References

- Refund workflow design and delivery plan: https://github.com/guardian/support-service-lambdas/issues/3942
- [Asana epic](https://app.asana.com/1/1210045093164357/project/1213134855566811/task/1220070924460390)
- [Design doc: DMCCA cancellation and refunds](https://docs.google.com/document/d/1HD8KhUndfSspOoB3vf5749eUqPZ4S-LkumFwM-CB-7Y/edit?tab=t.0)
- [DMCC cooling off and refund tables](https://docs.google.com/spreadsheets/d/16WsRtjNOTizvmmH_LKQDocn7K5AAim2j3N6hoMAnJp0/edit?gid=0#gid=0)
- [Zuora Orders API](https://developer.zuora.com/v1-api-reference/api/orders/)
- [Hono Zod OpenAPI](https://hono.dev/examples/zod-openapi)
- [Hono AWS Lambda adapter (`@hono/aws-lambda`)](https://hono.dev/docs/getting-started/aws-lambda)
- [Scalar HTML integration](https://scalar.com/products/api-references/getting-started)
- [Proof of concept #3610](https://github.com/guardian/support-service-lambdas/pull/3610)
- [AWS Step Functions developer guide](https://docs.aws.amazon.com/step-functions/latest/dg/welcome.html)
