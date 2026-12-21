# zuora-auto-cancel

## Overview

This handler is an API gateway called by Zuora on invoice overdue, which feeds an
SQS queue, which triggers AutoCancelSqsHandler.

- cancels subscriptions that have an overdue invoice, using the Zuora Orders API
- sends the associated cancellation emails via braze-emails-STAGE queue

## Testing

Run `sbt "project zuora-auto-cancel" test`.

## API key rollout

The new callout is `POST /callout` with `Content-Type: application/json` and the
stage-specific `X-API-Key` header. API Gateway checks the key before sending the
callout to SQS. The protected route queues the callout body and a fixed gateway
marker. It does not forward the key or other request headers. SQS allows direct
sends only from the API Gateway integration role and preserves SQS-managed
dead-letter queue redrive for authorised operators.

1. Deploy the stack and worker to CODE. Verify the API key is enabled and
   associated with the usage plan for the deployed stage. Share the key with the
   Zuora operator through the approved secret-sharing channel.
2. Validate in CODE with an approved test callout. Requests with no key or an
   invalid key should return 403 without reaching SQS. Use a test callout with
   `autoPay` set to `"false"` to verify that a valid key returns 200 with
   `{ "status": "accepted" }` and that the worker handles the message without
   making a cancellation. Check the SQS metrics and Lambda logs for each case.
   Confirm that the legacy template still delivers an `application/json` callout
   and that a valid test message can be redriven from the dead-letter queue.
3. In the Zuora sandbox template, add `/callout` to the URL, remove the old
   query parameters and set the `X-API-Key` header. Verify delivery from the
   template. Repeat the coordinated cutover for production after CODE sign-off.
4. Confirm the first scheduled callout arrives. A rejected key returns 403,
   which is outside the API Gateway 5xx alarm. Allow legacy messages to finish
   processing before removing `POST /`, the legacy token check and its S3
   permission in a follow-up change. Keep the existing Zuora settings for the
   transition. If rollback is needed, restore those settings before rolling back
   the stack or worker, and allow messages from `/callout` to drain before
   rolling the worker back. If rollback deletes the API key resource, the next
   deployment creates a different key value.

While `POST /` is available, legacy requests still reach SQS and are checked by
the worker. Removing this route completes the move to gateway validation.
