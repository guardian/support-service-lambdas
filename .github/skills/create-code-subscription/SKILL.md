---
name: create-code-subscription
description: Use when asked to create or copy any subscription in CODE or Zuora sandbox, including requests that name only the product (e.g. Ad-Lite).
---

# Create a CODE subscription

**CODE only, including reads.** Never fall back to PROD, even for catalogue or source lookups.
Load the [working-in-code skill](../working-in-code/SKILL.md) before making service calls. If it
cannot be invoked, read its `SKILL.md` directly.

Keep the approved sign-in email and use obviously synthetic data for generated contact details
(e.g. first name `Test`, last name `VoucherWithHolidayStops`). Use `N1 9GU` when a UK postcode is
required, and use test delivery and payment data.

## Workflow

1. **Resolve the fixture.** Start with a product or a CODE `A-S…` reference. Before planning billing,
   payment history or payment failures, read [invoices and payments](invoicesAndPayments.md).
   Before planning delivery records, holiday stops or credits, read
   [delivery and credits](deliveryAndCredits.md). Resolve the plan, dates, Salesforce contact,
   billing and add-ons. Explain and get agreement on any substitute.
2. **Preflight.** Verify access and the live plan, resolve the Identity and Salesforce path, and
   stop if required access is missing.
3. **Prepare and approve.** Offer a reusable recipe, suggesting the workspace if the user wants
   one. Pass Identity inputs at runtime. Apply the shared approval workflow to the resolved
   fixture, including which records will be reused or created. A plan-only request ends before
   fixture writes.
4. **Run and verify.** Run the recipe if created; otherwise execute the approved steps directly.
   Resolve or create the Identity, obtain the Salesforce IDs, and create the subscription.
   Read back its product, dates, Identity, Salesforce links and status before doing any add-ons.
   Continue through verification checkpoints without another approval unless the plan changes.
5. **Hand off or stop.** Keep the handoff short: report the exact sign-in email, the
   [CODE Manage link](https://manage.code.dev-theguardian.com/) (**Sign in with email**), the
   `A-S…` number, any issues or unverified steps, and the recipe location if created. Leave the
   fixture active by default. Don't cancel, refund or clean it up without separate approval.

## Product and Salesforce contact

- **Choose a template:** Without a supplied `A-S…` reference, use a suitable CODE subscription as
  a template for generic fields. Follow [Salesforce linkage](#salesforce-linkage) before reusing
  its account or contact IDs. Even with a supplied reference, copy dates, billing history or
  other subscription-specific details only when requested. Use approved CODE email lookups and
  ask which source to use if several match and a specific source matters.
- **Billing account:** Create a fresh Zuora billing account by default. Always use a fresh
  account if the fixture needs invoices, payments, or an AutoPay change; otherwise reuse a source
  account only if the user explicitly asks and its `IdentityId__c` matches the intended sign-in
  Identity. Verify the match before approval; a fresh alias needs its own account. Leave
  AutoPay off for new accounts and disable order-time billing and collection.
- **Find the rate plan:** Use the requested plan from the
  [CODE storefront catalogue](https://product-catalog.code.dev-guardianapis.com/product-catalog.json)
  regardless of `active`. Only if the product or rate plan is missing, use the
  [CODE catalogue snapshot](../../../modules/zuora-catalog/test/fixtures/catalog-code.json) or look
  it up directly in CODE Zuora. In either case, verify the selected plan's charges, price and
  effective dates in live CODE Zuora.
- **Creation path:** Prefer the [Orders helper](../../../modules/zuora/src/createSubscription/createSubscription.ts).
  For CSR scenarios, use [new-subscription-api](../../../handlers/new-subscription-api/README.md)
  as the reference; it uses the same creation flow as support-workers. If calling Zuora directly,
  check the exact endpoint's docs rather than reusing fields across Accounts and Orders. Not every
  route accepts backdated dates or billing controls.

## Identity and sign-in

- **Choose:** A bare `@guardian.co.uk` target defaults to a fresh `user.name+code-<tag>@guardian.co.uk`
  alias. Use an exact plus-address, or the bare address if explicitly requested, to reuse an
  existing Identity. Confirm the requester controls the mailbox; don't alias other domains automatically.
- **Reuse:** Look up the exact approved email with the [CODE Identity client](../../../modules/identity/src/identityClient.ts)
  and [`getUserByEmail`](../../../modules/identity/src/idapi.ts). Use the existing ID if found.
  If none is found, agree on fresh Identity creation before proceeding. Reuse does not require
  guest creation access.
- **Create:** Pick the fresh alias before approval, verify it's unused, and check guest creation
  access separately. Use `createGuestAccount(client, alias, true)` to request verification and
  read back the new ID. Don't use `getOrCreateUserFromEmail`: if the alias was taken, stop rather
  than reuse it. Link only this fixture to the new Identity on a fresh billing account with the
  alias as its contact email. The user completes verification from their inbox; never request
  their verification link or sign-in secrets.

## Salesforce linkage

Every valid fixture needs both Salesforce IDs on its CODE Zuora billing account.

- **Existing CODE subscription for the intended Identity:** Verify that both Salesforce IDs from
  its Zuora account are appropriate for the target Identity and fixture before reusing them.
  An Identity match alone isn't enough: a gift's `sfContactId__c` can point to the recipient,
  not the buyer. If the links can't be verified, resolve the correct Salesforce contact instead.
- **No reusable IDs:** Resolve the Salesforce contact for the target Identity or follow
  [support-workers contact registration](https://github.com/guardian/support-frontend/blob/HEAD/support-workers/src/typescript/services/salesforce.ts):
  `POST /services/apexrest/RegisterCustomer/v1/` with `newContact.IdentityID__c`. Never reuse
  another Identity's IDs for a fresh alias.

The [support-workers mapping](https://github.com/guardian/support-frontend/blob/HEAD/support-workers/src/typescript/lambdas/createZuoraSubscriptionTSLambda.ts)
sets `newAccount.crmId` from the Salesforce `AccountId` and `newAccount.customFields.sfContactId__c`
from the Salesforce Contact `Id`.

Verify the two Zuora fields and the `crmId` lookup used by Manage. Verify Salesforce sync if
access is available; otherwise say “Zuora linkage verified; Salesforce sync unverified.” Report
browser sign-in and Manage display separately.
