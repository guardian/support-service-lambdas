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
marker. It does not forward the key or other request headers. The SQS queue
policy restricts direct sends to the API Gateway integration role. Operators
with permission to assume `zuora-auto-cancel-redrive-STAGE` can use that role to
redrive from this handler's dead-letter queue to its input queue via SQS.

1. Deploy the stack and worker to CODE. Verify the API key is enabled and
   associated with the usage plan for the deployed stage. Share the key with the
   Zuora operator through the approved secret-sharing channel.
2. Validate in CODE with an approved test callout. Requests with no key or an
   invalid key should return 403 without reaching SQS. Use a test callout with
   `autoPay` set to `"false"` to verify that a valid key returns 200 with
   `{ "status": "accepted" }` and that the worker handles the message without
   making a cancellation. Check the SQS metrics and Lambda logs for each case.
   Verify that failed test messages reach the dead-letter queue. Redrive only
   when that queue contains approved test messages, since SQS moves all messages
   in the queue. Use the CODE redrive role and verify that the messages reach
   the input queue and the worker picks them up.
3. Verify delivery from the current template in the Zuora sandbox. Then add
   `/callout` to the URL, remove the old query parameters and set the `X-API-Key`
   header. Verify delivery again with the content type Zuora sends. Repeat the
   coordinated cutover for production after CODE sign-off.
4. Confirm the first scheduled callout arrives. If it does not, check the Zuora
   delivery status and API Gateway 4xx metrics. Rejected keys (403) and
   unsupported content types (415) do not trigger the 5xx alarm. Allow legacy
   messages to finish processing before removing `POST /`, the legacy token
   check and its S3 permission in a follow-up change. Keep the existing Zuora
   settings for the transition. To roll back, restore those settings and let
   `/callout` messages drain from the input queue. Check the dead-letter queue
   for any remaining `/callout` messages and resolve them while the current
   worker can still process them. Then roll back the build in Riff-Raff, which
   updates the stack and worker in order. If rollback deletes the API key
   resource, the next deployment creates a different key value.

While `POST /` is available, legacy requests still reach SQS and are checked by
the worker. Removing this route completes the move to gateway validation.
