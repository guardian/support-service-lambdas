# Cancellation API handler

## Overview

This handler contains

1. a Subscription cancellation API inside `src/cancel/`, and
2. a state machine for refunding in `src/refund`

### 1. Cancellation API

**WIP:** preview loads the subscription/account from Zuora, checks ownership
when an identity ID is supplied, and accepts active recurring contributions.
It returns `{ "type": "immediate", "willRefund": false }` without making changes.
Unsupported products and already-cancelled subscriptions return 400.
Execute cancels RCs in Zuora and sends confirmation emails and cancellation
events. Its response is always immediate/no-refund, even when the internal
Zuora cancellation date is future-dated or backdated. Do not connect real
customer journeys yet.

`immediate` means access ends today (entitlement updates usually propagate within
a day); `scheduled` includes the future `accessEndDate`.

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

In progress: `calculateRefund` is a placeholder that validates its input and
then fails. Other workflow Lambdas and the state machine are still to come.
The planned workflow replaces product-move-api's `RefundHandler`
(SQS `product-switch-refund-{stage}`) and its use of invoicing-api `/refund`.
Refund rules are carried over unchanged; initially only S+ is refund-eligible.

The workflow assumes the subscription is already cancelled. It never re-checks refund eligibility and never sends the
confirmation email or event.

1. If a refund is due: post the cancellation (negative) invoice and calculate the refund, which is the total of the
   invoice being refunded (charges plus tax).
2. Find the latest payment on that invoice (or, if no refund is due, on the latest positive invoice).
3. If it's a pending Direct Debit, wait for it to settle, checking daily; after 14 days, fail and alarm.
4. If it succeeded: refund if due, then balance the invoices.
5. If a Direct Debit fails to settle, backdate the cancellation to the start of the unpaid period (never later), balance
   the invoices, and send `cancelled-payment-email` if it was backdated.

Every step is safe to re-run: each Lambda checks Zuora for its own completed work first. Zuora idempotency keys aren't
used because they expire after 24 hours and cache failures.
See the issue below for the detailed rules.

### Flow Diagram

```mermaid
%%{init: {"flowchart": {"nodeSpacing": 15, "rankSpacing": 20, "padding": 4}, "themeVariables": {"fontSize": "11px"}}}%%
flowchart TD
    start(["Start"]) --> due{"Refund due?"}
    due -->|"yes"| gen["GenerateAndPostInvoice"]
    gen --> calc["CalculateRefund"]
    calc --> zero{"Zero amount?"}
    zero -->|"yes"| balance["BalanceNegativeInvoice"]
    zero -->|"no"| check["CheckPaymentSettlement"]
    due -->|"no"| check
    check --> status{"Payment?"}
    status -->|"DD Pending"| days{"Under 14 days?"}
    days -->|"yes"| wait["Wait 24h"]
    wait --> check
    days -->|"no"| fail(["Fail and alarm"])
    status -->|"(Success AND NOT DD) OR (DD AND Settled)"| sdue{"Refund due?"}
    sdue -->|"yes"| refund["CreateRefund"]
    sdue -->|"no"| done(["Succeed"])
    refund --> adjust["AdjustPaidInvoice"]
    status -->|"FailedToSettle"| backdate["BackdateCancellation"]
    backdate --> regen["RegenerateInvoice"]
    regen --> recalc["CalculateCredit"]
    recalc --> adjust
    adjust --> balance
    balance --> failed{"Backdated?"}
    failed -->|"yes"| email["SendPaymentFailedEmail"]
    failed -->|"no"| done
    email --> done

    classDef task fill:#0d47a1,stroke:#002171,color:#ffffff,font-weight:bold
    classDef terminal fill:#1b5e20,stroke:#003300,color:#ffffff,font-weight:bold
    classDef failure fill:#b71c1c,stroke:#7f0000,color:#ffffff,font-weight:bold
    classDef decision fill:#e65100,stroke:#ac1900,color:#ffffff,font-weight:bold
    class gen,calc,check,refund,adjust,balance,wait,backdate,regen,recalc,email task
    class start,done terminal
    class fail failure
    class due,zero,status,days,sdue,failed decision
```

## Alarms

Alarms go to Lifecycle via alarms-handler.

| Alarm                   | Raised when                                                                                         | Status                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Cancellation API errors | the API returns a 5xx, including when the refund workflow can't be started (`StartExecution` fails) | API Gateway 5xx alarm configured; workflow startup not implemented |
| Refund workflow failed  | an execution fails, times out or is aborted: a customer not refunded, or a failed DD not acted on   | TODO                                                               |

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
