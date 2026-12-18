# Delivery and credits for CODE subscription fixtures

A holiday credit comes from stopping an issue. A delivery-problem credit comes from reporting a
problem on a delivery record. Check which path the product supports in Manage before setting up
the fixture. Leave the credit pending; do not execute cancellation.

## Holiday stop

- Use the [deployed CODE holiday-stop API](../../../handlers/holiday-stop-api/README.md) to create
  the stop. If `SF_Subscription__c.Product_Name__c` is blank or suspected to be blank, verify the
  correct name in CODE Zuora. With approval, fill in the missing field on the CODE fixture record.
  If Salesforce access is unavailable, give the user a direct link to the CODE Salesforce
  subscription record and the exact value to enter under **Product Name** (e.g. `Newspaper Voucher`).
  This is a fixture workaround, not a catalogue sync repair.
- After creation, use the read-only cancellation lookup with the intended cancellation date and
  verify the credit is outstanding. A successful write alone does not verify the credit.

## Delivery problem

- **Preflight:** Check the CODE Salesforce sandbox, contact and delivery write access. For credit,
  verify the [deployed CODE delivery API](../../../handlers/delivery-records-api/README.md)
  with its API key and the fixture Identity.
- **Seed and request:** Seed delivery rows in Salesforce and verify they belong to the new
  subscription. Request credit via the deployed CODE API POST, not direct Salesforce case or
  credit writes. Check
  [processor eligibility](../../../handlers/delivery-problem-credit-processor/src/main/scala/com/gu/deliveryproblemcreditprocessor/DeliveryCreditProcessor.scala)
  if the credit will be processed.
- **Manage escalation:** Read back the pending credit through the CODE API with the same Identity.
  The read-only `/cancel?effectiveCancellationDate=...` lookup should include it at Manage's
  cutoff and exclude it after the invoice date. Don't preview or execute cancellation.
