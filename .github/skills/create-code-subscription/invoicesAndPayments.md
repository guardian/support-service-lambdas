# Invoices and payments for CODE subscription fixtures

The invoice-generation helper bills the whole account, not a single subscription.

- **Preflight:** Derive invoice and service dates from the live charge trigger, bill cycle,
  advance/arrears timing and term boundaries. Check open accounting periods and needed renewals.
  Use the [support-workers payment-method list](https://github.com/guardian/support-frontend/blob/HEAD/support-workers/src/typescript/model/paymentMethod.ts).
- **Explicit billing:** Disable AutoPay and order-time billing/collection so attempts are controlled.
  Use the [invoice helpers](../../../handlers/cancellation-api/src/refund/zuora/invoiceGeneration.ts) to
  generate one period at a time with explicit invoice and target dates. Before posting or paying,
  check the draft's dates and amount and verify its items belong to the fixture. Submit payments
  explicitly: use external entries when only paid balances matter, or Stripe sandbox payments
  when the payment history itself matters. Disclose when payment dates differ from invoice dates.

| Goal                                       | Method                                                                                                                                                                                                                                                   | Verify                                                                                                                            |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Paid history without debits                | [`type: External`](https://developer.zuora.com/v1-api-reference/api/payments/post_createpayment) with enabled `paymentMethodType` and no electronic method or gateway ID.                                                                                | Processed payment applied to the posted invoice with zero balance.                                                                |
| Successful card payments, then one decline | **Prefer Stripe** for payment-failure fixtures. Use [test card or token](https://docs.stripe.com/testing) `4242 4242 4242 4242` / `pm_card_visa` for successes, then `4000 0000 0000 0341` / `pm_card_chargeCustomerFail` for a decline after attaching. | Make one attempt on the latest open invoice. Check the Stripe decline, Zuora electronic payment in `Error`, and amount still due. |
| Direct Debit settlement failure            | Use the matching [GoCardless sandbox simulator](https://docs.gocardless.com/docs/api-reference/scenario-simulator) (`payment_failed` requires an eligible payment and active Bacs mandate) or an approved CODE Zuora reconciliation path.                | `FailedToSettle` and an outstanding invoice. `Processed / Submitted` isn't failure, even if the invoice shows zero balance.       |

- **Stripe setup:** Verify the sandbox and checkout gateway as described in
  [working-in-code](../working-in-code/SKILL.md). Attach the card through CODE card update or the
  [support-workers Stripe customer setup](https://github.com/guardian/support-frontend/blob/HEAD/support-workers/src/typescript/services/stripe.ts).
  Zuora CCRT uses the attached `pm_…` as `tokenId` and `cus_…` as `secondTokenId`.
  Changing the default method won't change an existing payment.
- **Direct Debit permissions:** Before submitting, verify the simulator/reconciliation path and
  any required permissions. Rejection can require **Unapply Payment**; changing `FailedToSettle`
  requires **Edit Payment Gateway Status**. Refunding an applied payment also requires
  unapplication, even if the operation does it internally. An external refund doesn't move money
  or record a failed attempt. If a write is rejected, read back the invoice and payment rather
  than sending another payment or substituting a status-only update.
