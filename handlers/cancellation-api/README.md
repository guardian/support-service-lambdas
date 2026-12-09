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

Execute supports Recurring Contributions, Supporter Plus, and subscriptions
with no current plan. It sends confirmation emails and cancellation events
after cancelling in Zuora. For Supporter Plus, an eligible cooling-off
cancellation backdates to `LastPlanAddedDate__c`. Otherwise an unpaid latest
invoice can trigger immediate cancellation without a refund; a paid
cancellation is scheduled for the shared paid-through date. Both products
require the current plan's charges to agree on a paid-through date when
using that fallback. A missing date, conflicting dates, or a date at or
before today after the noon bill-run deadline is an error.
Do not connect real customer journeys yet.

`immediate` means access ends today (entitlement updates usually propagate within
a day); `scheduled` includes the future `accessEndDate`.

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
the money after a subscription has been cancelled. After a confirmed RC or
S+ order, execute starts it if the order backdated to an unpaid invoice
or the latest posted positive invoice is less than 30 days old and the
account's current gateway indicates Direct Debit. S+ also starts it when a
cooling-off refund is due. The API does not look up payments to decide whether
to start the workflow; the workflow checks actual settlement.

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
	"refundDue": true
}
```

1. If a refund is due, generate and post the cancellation (negative) invoice, and calculate the refund: the total,
   including tax, of the invoice being refunded. If it's zero, just balance the invoices.
2. Select the latest posted positive invoice. If a refund is due and its invoice ID doesn't match, stop for manual
   recovery. If an immediately previous posted net-positive invoice exists,
   require zero balance and confirmed payment settlement. Otherwise stop for
   manual recovery without waiting or changing its AutoPay.
   Verify that the latest invoice belongs only to the cancelled
   subscription, then turn off invoice AutoPay and read the latest payment.
   Use the amount and balance from selection to decide whether to finish,
   wait, or backdate.
   - **Pending** (an unsettled Direct Debit or a payment still processing): wait 24 hours and check again.
   - **Settled**: refund the payment if a refund is due, then balance the invoices.
   - **Failed**, or nothing paid on an owed invoice: backdate the cancellation to the start of the unpaid period, calculate
     the credit, and balance the invoices. Send `cancelled-payment-email` if the date changed and there is a payment ID.
3. Balancing brings the paid and negative invoices to zero with invoice item adjustments.

- Every step is safe to re-run: each Lambda checks Zuora for its own completed work first. Zuora idempotency keys aren't
  used because they expire after 24 hours and cache failures.
- Errors are retried with backoff for about a day, to ride out a Zuora or AWS outage. A `PermanentError` (one that
  retrying can't fix) fails the execution straight away.
- The workflow fails rather than change anything shared with another subscription: an invoice that includes another
  subscription's charges, or a payment that was also applied to another invoice. These need handling by hand.
- An execution still waiting for a payment to settle after 14 days times out.

Any failure raises the [alarm](#alarms). Find the execution in the Step Functions console: its error says which step
failed and why. Once the cause is fixed, redrive the execution to resume from the failed step.

See [#3942](https://github.com/guardian/support-service-lambdas/issues/3942) for the detailed rules.

### Flow diagram

```mermaid
%%{init: {"flowchart": {"nodeSpacing": 15, "rankSpacing": 20, "padding": 4}, "themeVariables": {"fontSize": "11px"}}}%%
flowchart TD
    start(["Start"]) --> due{"Refund due?"}
    due -->|"yes"| gen["GenerateCancellationInvoice"]
    gen --> calc["CalculateRefund"]
    calc --> zero{"Zero amount?"}
    zero -->|"yes"| balance["BalanceInvoices"]
    zero -->|"no"| check["CheckPaymentSettlement"]
    due -->|"no"| check
    check --> status{"Payment?"}
    status -->|"Pending"| wait["Wait 24h"]
    wait --> check
    status -->|"Settled, refund due"| refund["CreateRefund"]
    status -->|"Settled, no refund due"| done(["Succeed"])
    refund --> balance
    status -->|"Failed"| backdate["BackdateCancellation"]
    backdate --> credit["CalculateCredit"]
    credit --> balance
    balance --> failed{"Backdated after a failed payment?"}
    failed -->|"yes"| email["SendPaymentFailedEmail"]
    failed -->|"no"| done
    email --> done

    classDef task fill:#0d47a1,stroke:#002171,color:#ffffff,font-weight:bold
    classDef terminal fill:#1b5e20,stroke:#003300,color:#ffffff,font-weight:bold
    classDef decision fill:#e65100,stroke:#ac1900,color:#ffffff,font-weight:bold
    class gen,calc,check,refund,balance,wait,backdate,credit,email task
    class start,done terminal
    class due,zero,status,failed decision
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
