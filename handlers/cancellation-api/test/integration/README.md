# RC cancellation integration tests

These scenarios exercise the local or deployed API with real CODE services.
Run all commands from the handler root (`handlers/cancellation-api`).

**Both targets create real CODE data, may collect sandbox payments, and send
emails/events.** Fixtures are left in place, including after failures; there
is no cleanup, automatic cancellation retry or refund processing. Never run
these fixtures against PROD.

## Setup

Get fresh **Janus Local Dev credentials for Membership** under the AWS profile
`membership`. Find or take out a CODE subscription under your email address and
note its subscription number.

```sh
cp test/integration/integration.example.ts test/integration/integration.local.ts
```

Edit the gitignored `integration.local.ts`: replace `A-S...` with your
`referenceSubscriptionNumber` and choose `target: 'local'` or `'deployed-code'`.
Both fields are required; missing or invalid config fails before CODE access.
The TypeScript file supports comments and type-checking.

The reference supplies the email, Identity ID and Salesforce IDs for new
fixtures; it is never modified. Normally each fixture gets a **new Zuora
account**, associated with your identity so it appears in your MMA. Only the
shared-account scenario adds another RC to a newly created test account.

## Local or deployed CODE

`target: 'local'` runs the checked-out API in process with CODE/sandbox services.
No local HTTP server or deployment is needed. It records refund-workflow
start requests without starting executions. The deployed CODE target does
start the workflow for qualifying cancellations.

For `target: 'deployed-code'`, deploy your branch's TypeScript CI build through
[Riff-Raff](https://riffraff.gutools.co.uk/), project
`support-service-lambdas::cancellation-api`, to **CODE**, and wait for completion.
Pushing alone does not deploy. Skip deployment if testing the existing CODE
version. The API key is fetched automatically from AWS; both targets still need
Janus credentials for fixture setup and verification.

## Run a scenario

Start with one scenario, selecting a test filename from the table:

```sh
pnpm it-test --runInBand rcCancellation.test.ts
```

| Test | Checks |
| --- | --- |
| [rcCancellation.test.ts](rcCancellation.test.ts) | Paid RC cancels at its future paid-through date; billing generates no further invoices. |
| [rcPauseCancellation.test.ts](rcPauseCancellation.test.ts) | Active two-month pause; correct cancellation date and no invoices when billing beyond the pause. |
| [rcPaymentFailureCancellation.test.ts](rcPaymentFailureCancellation.test.ts) | Backdates to the unpaid period. Local mode checks the workflow handoff; deployed CODE checks the matching posted credit and zero invoice balances. |
| [rcMultipleUnpaidCancellation.test.ts](rcMultipleUnpaidCancellation.test.ts) | Local only: selects the oldest of two unpaid periods, runs backdating and balancing against CODE, and disposes of the fixture. |
| [rcSwitchCancellationCredit.test.ts](rcSwitchCancellationCredit.test.ts) | Local only: selects the net upgrade invoice, not the gross cancellation credit, in CODE and disposes of the fixture. |
| [rcPendingAmountChangeCancellation.test.ts](rcPendingAmountChangeCancellation.test.ts) | Future amount change does not alter the paid-through cancellation date or cause more invoices. |
| [rcFutureStartCancellation.test.ts](rcFutureStartCancellation.test.ts) | Future-start RC cancels effective today and never generates an invoice. |
| [rcSharedAccountCancellation.test.ts](rcSharedAccountCancellation.test.ts) (temporarily skipped) | AutoPay preservation on shared accounts; blocked by AutoPay turning off after adding a second RC, even without cancellation. See the test note. |
| [rcBeyondTermCancellation.test.ts](rcBeyondTermCancellation.test.ts) | Renewal then cancellation complete in one order beyond term end, without extra invoices or payments. |

All check immediate/no-refund responses and independently read Zuora state.
Where tests explicitly run post-cancellation billing, that is not API behavior.
In the deployed payment-failure test, billing and balancing come from the workflow.
The unpaid case does not bill afterwards; the shared account should continue
billing its remaining RC.

`pnpm test` excludes these scenarios. To list them without executing:

```sh
pnpm it-test --listTests 'test/integration/rc.*Cancellation.test.ts'
```

## Helpers and failures

Shared setup and RC operations live in [helpers/testContext.ts](helpers/testContext.ts);
scenario assertions stay in the test files.

**An API failure can occur after Zuora cancellation succeeds**, for example if
email or event publication fails. Inspect the logged subscription/order IDs
before deciding whether to rerun. Logs contain test-user details; do not commit
them.

## References

- [Handler README](../../README.md)
- [Local Development IAM role](../../../iam-policies/README.md)
- [Zuora Orders API](https://developer.zuora.com/v1-api-reference/api/orders/post_order)
