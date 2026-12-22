# zuora-auto-cancel

## Overview

This handler is an API gateway called by Zuora on invoice overdue, which feeds an
SQS queue, which triggers AutoCancelSqsHandler.

- cancels subscriptions that have an overdue invoice, using the Zuora Orders API
- sends the associated cancellation emails via braze-emails-STAGE queue

## Testing

Run `sbt "project zuora-auto-cancel" test`.

## API key rollout

The existing `POST /` callout requires `Content-Type: application/json` and the
stage-specific `X-API-Key` header. API Gateway checks the key before sending the
callout to SQS. The protected route queues the callout body and a fixed gateway
marker. It does not forward the key or other request headers. The SQS queue
policy restricts direct sends to the API Gateway integration role. Operators
with permission to assume `zuora-auto-cancel-redrive-STAGE` can use that role to
redrive from this handler's dead-letter queue to its input queue via SQS.

1. Coordinate the deployment and template update with the Zuora operator
   outside the daily notification window. Save the previous template settings
   for rollback. Deploy the stack and worker to CODE, verify the key is enabled
   and associated with the usage plan, and share it through the approved
   secret-sharing channel.
2. Validate in CODE with an approved test callout. Requests with no key or an
   invalid key should return 403 without reaching SQS. Use a test callout with
   `autoPay` set to `"false"` to verify that a valid key returns 200 with
   `{ "status": "accepted" }` and that the worker handles the message without
   making a cancellation. Confirm that a request using only the legacy query
   token is rejected. Check the SQS metrics and Lambda logs for each case.
   Verify that failed test messages reach the dead-letter queue. Redrive only
   when that queue contains approved test messages, since SQS moves all messages
   in the queue. Use the CODE redrive role and verify that the messages reach
   the input queue and the worker picks them up.
3. Use the root URL in the Zuora sandbox template, remove the old query
   parameters and set the `X-API-Key` header. Verify delivery with the
   content type Zuora sends. Repeat the coordinated cutover after CODE sign-off.
4. Confirm the first scheduled callout arrives. If it does not, check the Zuora
   delivery status and API Gateway 4xx metrics. Rejected keys (403) and
   unsupported content types (415) do not trigger the 5xx alarm.

The worker still checks the legacy token on messages queued with the old
mapping. Once those messages have been resolved in both queues, the token
check and the permission to read its S3 configuration can be removed.

## Rollback

Coordinate rollback with the Zuora operator outside the daily notification
window. Restore the previous template settings and let messages with the gateway
marker drain from the input queue. Resolve any remaining messages with the marker
in the dead-letter queue while the current worker can still process them. Then
roll back the build in Riff-Raff, which updates the stack and worker in order. If
rollback deletes the API key resource, the next deployment creates a different
key value.
