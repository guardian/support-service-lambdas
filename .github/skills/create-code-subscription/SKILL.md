---
name: create-code-subscription
description: Use when asked to create or copy any subscription in CODE or Zuora sandbox, including requests that name only the product (e.g. Ad-Lite).
---

# Create a CODE subscription

**CODE only, including reads.** Verify the Zuora tenant and any Salesforce sandbox. Never fall back to
PROD, even for catalogue or source lookups. Keep the approved sign-in email and use obviously
synthetic data for generated contact details (e.g. first name `Test`, last name
`VoucherWithHolidayStops`). Use `N1 9GU` when a UK postcode is required, and use test delivery and
payment data. Published test cards and tokens and non-secret CODE fixture IDs may be shared. Keep
API keys, passwords and session or OAuth tokens out of chat, shell history and recipes, even in CODE.

## Workflow

1. **Resolve the fixture.** Start with a product or a CODE `A-S…` reference. Resolve the plan, dates,
   Salesforce contact, billing and optional add-ons. Explain and get agreement on any substitute.
2. **Preflight.** Verify access and the live plan, resolve the Identity and Salesforce path, and
   check the requirements for the requested billing or delivery scenario below. Stop if access
   required to complete the fixture is missing.
3. **Prepare and approve.** Offer a reusable recipe. If the user wants one, ask where to save it,
   suggesting the workspace. Use existing helpers and CODE checks, and pass identity inputs at
   runtime. Before any fixture write, show the resolved fixture, which records will be reused or
   created, and any side effects, then ask for approval once. A plan-only request stops here
   without fixture writes.
4. **Run and verify.** Run the recipe if created; otherwise execute the approved steps directly.
   Resolve or create the Identity, obtain the Salesforce IDs, and create the subscription.
   Read back its product, dates, Identity, Salesforce links and status before doing any add-ons.
   Continue through verification checkpoints without another approval unless the plan changes.
5. **Hand off or stop.** Keep the handoff short: report the exact sign-in email, the
   [CODE Manage link](https://manage.code.dev-theguardian.com/) (**Sign in with email**), the
   `A-S…` number, and any issues or unverified steps. Include the recipe location if created.
   Offer follow-up CODE API testing, such as reading delivery records or testing cancellation;
   any follow-up write needs separate approval. Leave the fixture active by default. If a step
   fails, stop and report what exists. Read back an uncertain write before retrying; don't
   automatically start over, cancel, refund or clean up. For a Lambda HTTP 500, report the request
   ID if available, the UTC timestamp, and a direct link to the affected CODE CloudWatch log group
   (e.g. [holiday-stop-api-CODE](https://eu-west-1.console.aws.amazon.com/cloudwatch/home?region=eu-west-1#logsV2:log-groups/log-group/$252Faws$252Flambda$252Fholiday-stop-api-CODE)).

## Product and Salesforce contact

- **Choose a template:** Without a supplied `A-S…` reference, use a suitable CODE subscription as
  a template for generic fields. Reuse the Salesforce link fields from any CODE subscription for
  the intended Identity, or follow [Salesforce linkage](#salesforce-linkage) if none is available.
  Even with a supplied reference, copy dates, billing history or other subscription-specific
  details only when requested. Use approved CODE email lookups and ask which source to use if
  several match and a specific source matters.
- **Billing account:** When copying a subscription, create a fresh Zuora billing account and
  subscription by default. Reuse the source billing account only if the user explicitly asks for it.
- **Find the rate plan:** Use the requested plan from the
  [CODE storefront catalogue](https://product-catalog.code.dev-guardianapis.com/product-catalog.json)
  regardless of `active`. Only if the product or rate plan is missing, use the
  [CODE catalogue snapshot](../../../modules/zuora-catalog/test/fixtures/catalog-code.json) or look
  it up directly in CODE Zuora. In either case, verify the selected plan's charges, price and
  effective dates in live CODE Zuora.
- **Start with current creation paths:** Check the
  [support-workers creation step](https://github.com/guardian/support-frontend/blob/HEAD/support-workers/src/typescript/lambdas/createZuoraSubscriptionTSLambda.ts).
  Prefer the [Orders helper](../../../modules/zuora/src/createSubscription/createSubscription.ts)
  and check its [purchase schema](../../../modules/product-catalog/src/productPurchaseSchema.ts)
  and [date mapping](../../../modules/zuora/src/createSubscription/subscriptionDates.ts). If calling
  Zuora directly, check the docs for that endpoint rather than reusing fields across Accounts and
  Orders. Not every route accepts backdated dates or billing controls.
- **If the standard path doesn't support the plan:** Check
  [new-product-api](../../../handlers/new-product-api/README.md), the customer-support path.
  Only investigate older support-workers revisions or the archived
  [membership-frontend](https://github.com/guardian/membership-frontend) if current paths can't
  produce a working fixture.

## Access checks

- **Zuora:** Use the local `membership` profile in `eu-west-1` and
  [`ZuoraClient.create('CODE')`](../../../modules/zuora/src/zuoraClient.ts) where practical.
  Otherwise follow its [credential loader](../../../modules/zuora/src/auth/oAuthCredentials.ts)
  and [CODE endpoint selection](../../../modules/zuora/src/utils/common.ts). Verify the tenant
  with a read-only request without displaying credentials. For expired credentials or denied
  access, follow
  [CODE credential access](../code-credential-access/SKILL.md).
- **Membership account APIs:** Send `x-identity-id` with the verified fixture Identity on every
  request to a CODE membership account API Gateway Lambda.
- **Salesforce:** Avoid paths that need salesforce access if possible.  When direct access is needed, verify the named connection resolves to the
  matching CODE sandbox (`Organization.IsSandbox`) and check the permissions for the intended
  writes. In a browserless devcontainer, guide the user through host browser login and interactive
  OAuth access token import using the [Salesforce CLI login reference](https://developer.salesforce.com/docs/atlas.en-us.sfdx_cli_reference.meta/sfdx_cli_reference/cli_reference_org_commands_unified.htm).

## Identity and sign-in

- **Choose:** A bare `@guardian.co.uk` target defaults to a fresh `user.name+code-<tag>@guardian.co.uk`
  alias. Use an exact plus-address, or the bare address if explicitly requested, to reuse an
  existing Identity. Confirm the requester controls the mailbox; don't alias other domains automatically.
- **Check:** Pick the alias before approval. Use the approved [CODE Identity client](../../../modules/identity/src/identityClient.ts)
  and [`getUserByEmail`](../../../modules/identity/src/idapi.ts) to check it's unused. Verify guest
  creation access separately from lookup access.
- **Create:** Use `createGuestAccount(client, alias, true)` to request verification and
  read back the new ID. Don't use `getOrCreateUserFromEmail`: if the alias was taken, stop rather
  than reuse it. Link only this fixture to the new Identity on a fresh billing account with the
  alias as its contact email. The user completes any email verification from their inbox. Never
  request their verification link or sign-in secrets.

## Salesforce linkage

Every valid fixture needs both Salesforce IDs on its CODE Zuora billing account.

- **Existing CODE subscription for the intended Identity:** Reuse the Salesforce IDs from its Zuora
  account. No Salesforce login or duplicate lookup is needed.
- **No reusable IDs:** Resolve the Salesforce contact for the target Identity or follow
  [support-workers contact registration](https://github.com/guardian/support-frontend/blob/HEAD/support-workers/src/typescript/services/salesforce.ts):
  `POST /services/apexrest/RegisterCustomer/v1/` with `newContact.IdentityID__c`. Never reuse
  another Identity's IDs for a fresh alias.

The [support-workers mapping](https://github.com/guardian/support-frontend/blob/HEAD/support-workers/src/typescript/lambdas/createZuoraSubscriptionTSLambda.ts)
sets `newAccount.crmId` from the Salesforce `AccountId` and `newAccount.customFields.sfContactId__c`
from the Salesforce Contact `Id`.

Verify the two Zuora fields and the `crmId` lookup used by Manage. Verify Salesforce sync if
access is available; otherwise say “Zuora linkage verified; Salesforce sync unverified.” Report
browser sign-in and Manage display separately. For a fresh alias, verify the isolated subscription
list through an approved CODE read path if available.

## Invoices and payments

- **Preflight:** Derive invoice and service dates from the live charge trigger, bill cycle,
  advance/arrears timing and term boundaries. Check open accounting periods and needed renewals.
  Use the [support-workers payment-method list](https://github.com/guardian/support-frontend/blob/HEAD/support-workers/src/typescript/model/paymentMethod.ts).
- **Explicit billing:** Disable AutoPay and order-time billing/collection so attempts are controlled.
  Use the [invoice helpers](../../../handlers/cancellation-api/src/refund/zuora/invoiceGeneration.ts) to
  generate one period at a time with explicit invoice and target dates; check the draft's dates and
  amount before posting. Submit payments explicitly: use external entries when only paid balances
  matter, or Stripe sandbox payments when the payment history itself matters. Disclose when
  payment dates differ from invoice dates.

| Goal | Method | Verify |
| --- | --- | --- |
| Paid history without debits | [`type: External`](https://developer.zuora.com/v1-api-reference/api/payments/post_createpayment) with enabled `paymentMethodType` and no electronic method or gateway ID. | Processed payment applied to the posted invoice with zero balance. |
| Successful card payments, then one decline | **Prefer Stripe** for payment-failure fixtures. Use [test card or token](https://docs.stripe.com/testing) `4242 4242 4242 4242` / `pm_card_visa` for successes, then `4000 0000 0000 0341` / `pm_card_chargeCustomerFail` for a decline after attaching. | Make one attempt on the latest open invoice. Check the Stripe decline, Zuora electronic payment in `Error`, and amount still due. |
| Direct Debit settlement failure | Use the matching [GoCardless sandbox simulator](https://docs.gocardless.com/docs/api-reference/scenario-simulator) (`payment_failed` requires an eligible payment and active Bacs mandate) or an approved CODE Zuora reconciliation path. | `FailedToSettle` and an outstanding invoice. `Processed / Submitted` isn't failure, even if the invoice shows zero balance. |

- **Stripe setup:** Follow the [support-workers Stripe config and gateway mapping](https://github.com/guardian/support-frontend/blob/HEAD/support-workers/src/typescript/services/stripe.ts)
  for the checkout being tested, verify test mode, and attach the card through CODE card update
  or the support-workers Stripe customer setup.
  Zuora CCRT uses the attached `pm_…` as `tokenId` and `cus_…` as `secondTokenId`.
  Changing the default method won't change an existing payment.
- **Direct Debit permissions:** Before submitting, verify the simulator/reconciliation path and
  any required permissions. Rejection can require **Unapply Payment**; changing `FailedToSettle`
  requires **Edit Payment Gateway Status**. Refunding an applied payment also requires
  unapplication, even if the operation does it internally. An external refund doesn't move money
  or record a failed attempt. If a write is rejected, read back the invoice and payment rather
  than sending another payment or substituting a status-only update.

## Holiday and delivery-problem credits

A holiday credit comes from stopping an issue. A delivery-problem credit comes from reporting a
problem on a delivery record. Check which path the product supports in Manage before setting up
the fixture.

### Holiday stop

- Use the [deployed CODE holiday-stop API](../../../handlers/holiday-stop-api/README.md) to create
  the stop. If `SF_Subscription__c.Product_Name__c` is blank or suspected to be blank, verify the
  correct name in CODE Zuora. With approval, fill in the missing field on the CODE fixture record.
  If Salesforce access is unavailable, give the user a direct link to the CODE Salesforce
  subscription record and the exact value to enter under **Product Name** (e.g. `Newspaper Voucher`).
  This is a fixture workaround, not a catalogue sync repair.
- After creation, use the read-only cancellation lookup with the intended cancellation date and
  verify the credit is outstanding. A successful write alone does not verify the credit.

### Delivery problem

- **Preflight:** Check the CODE Salesforce sandbox, contact and delivery write access. For credit,
  verify the [deployed CODE delivery API](../../../handlers/delivery-records-api/README.md)
  with its API key and the fixture Identity.
- **Seed and request:** Seed delivery rows in Salesforce and verify they belong to the new
  subscription. Request credit via the deployed CODE API POST, not direct Salesforce case or
  credit writes. Check
  [processor eligibility](../../../handlers/delivery-problem-credit-processor/src/main/scala/com/gu/deliveryproblemcreditprocessor/DeliveryCreditProcessor.scala)
  if the credit will be processed.
- **Manage escalation:** Leave the credit pending and read it back through the CODE API with
  the same Identity. The read-only `/cancel?effectiveCancellationDate=...` lookup should include
  it at Manage's cutoff and exclude it after the invoice date. Don't preview or execute cancellation.
