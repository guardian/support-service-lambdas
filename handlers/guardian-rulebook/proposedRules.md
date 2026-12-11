# Documented-only rules

These Guardian rules and proposals are not checked by the Lambda. An
approved policy or exception can stay here until someone chooses to implement
it. A proposal is not an assumption code can rely on.

| Rule or exception | Status | What it means |
| --- | --- | --- |
| Payments cover the full outstanding invoice balance | Expected; not checked | A settled payment should clear the outstanding balance it was taken for. A settled payment that leaves a positive balance should be assessed by a separate rule, not treated as recovery by the payment-failure checker. |
| Forward-dated cancellation | Supported exception; not checked | An authorised cancellation may take effect at a future date. Zuora can show `Cancelled` while the subscription still has service and payments due. Do not treat the status alone as proof that service has ended. |
| Account and subscription shape | Proposed | One active main rate plan per subscription is the normal shape; investigate simultaneous main plans that aren't explained by a supported product change. Multiple subscriptions on an account are a supported exception: attribute invoice items to the right subscription. |
| Due dates on ordinary positive invoices | Proposed | Check whether ordinary positive invoices are due on the invoice date and cover service starting on that date. Assess credits and zero-value invoices separately. |
| Clearing invoice balances | Proposed | Document the approved ways credits and adjustments can clear an invoice without a cash payment. Don't assume one invoice maps to one subscription or payment. |
| Direct Debit settlement timing | Proposed | Document expected time from submission to settlement or failure. A zero invoice balance is not evidence that a pending Direct Debit settled. |
