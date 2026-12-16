## An API for handling the multiple account features of the Digital Plus product

See [this document](https://docs.google.com/document/d/1eqMn9zkg-iRK3Gi9ecmgGh8WWUYpLX6B3cOasTRYpns/edit?tab=t.0#heading=h.n725ldbma47t) for more details.

## URLs

#### CODE - https://multiple-account-api-code.support.guardianapis.com/

#### PROD - https://multiple-account-api.support.guardianapis.com/

## OpenAPI

The OpenAPI description for this handler is in `openapi.yaml`. The spec is linted automatically as part of `pnpm package`.

### Validate and preview locally

```bash
# Lint the OpenAPI spec
pnpm --filter multiple-account-api openapi:lint

# Open an interactive preview in the browser
pnpm --filter multiple-account-api openapi:preview
```

### External documentation

- OpenAPI specification: https://spec.openapis.org/oas/latest.html
- Redocly CLI: https://redocly.com/docs/cli/

## Endpoints

### Create new invitation

#### Request:

POST /invitation

Headers: 'x-identity-id' - the identity id of the user creating the invitation

```JSON
{
  "subscriptionName": "A-S00974337",
  "secondaryUserEmail": "integration-test2+multiple-account@theguardian.com"
}
```

#### Response:

```JSON
{
  "invitationCode":"RpwR62kMnAxe"
}
```

#### Validation:

- The subscription must be an active subscription with the `multipleAccounts` benefit (eg. Digital Plus, Newspaper etc.) and must belong to the user creating the invitation
- The number of existing invitations for the subscription must be less than the maximum allowed (currently 5)
- There must not be an existing invitation for the same secondary user email and subscription

### List invitations for a primary subscription

#### Request:

GET /subscriptions/{subscriptionName}/invitations

Headers: 'x-identity-id' - the identity id of the primary user

Example path: /subscriptions/A-S00974337/invitations

#### Response:

```JSON
{
  "invitations": [
    {
      "subscriptionName": "A-S00974337",
      "invitationCode": "RpwR62kMnAxe",
      "primaryIdentityId": "20012345",
      "secondaryIdentityId": "30067890",
      "invitedDate": "2026-06-12",
      "expiryDate": 1781222400
    }
  ]
}
```

`expiryDate` is in epoch **seconds**, because it is also the DynamoDB TTL attribute.

### List secondary users for a primary subscription

#### Request:

GET /subscriptions/{subscriptionName}/secondary-users

Headers: 'x-identity-id' - the identity id of the primary user

Example path: /subscriptions/A-S00974337/secondary-users

#### Response:

```JSON
{
  "secondaryUsers": [
    {
      "subscriptionName": "A-S00974337",
      "secondaryIdentityId": "30067890",
      "primaryIdentityId": "20012345",
      "acceptedDate": "2026-06-12T00:00:00.000Z"
    }
  ]
}
```

### List secondary users for subscription cancellation

This service-to-service endpoint is for callers that need to clean up secondary-user
data when a primary subscription ends. It uses API-key authentication and does
not require an `x-identity-id` header.

#### Request:

GET /subscriptions/{subscriptionName}/secondary-users/cancellation-candidates

#### Response:

```JSON
{
  "secondaryIdentityIds": ["30067890"]
}
```

The response includes retained users whose access term has ended, but excludes
users who were already removed individually.

### Delete a secondary user from a subscription

#### Request:

DELETE /subscriptions/{subscriptionName}/secondary-users/{secondaryIdentityId}

Headers: 'x-identity-id' - the identity id of the user removing the secondary
user. This is required and must match either the `primaryIdentityId` (the
primary removing the secondary user) or the `secondaryIdentityId` (the secondary
user removing themselves) of the secondary user record.

Example path: /subscriptions/A-S00974337/secondary-users/30067890

The secondary user record is soft deleted: the record is retained for two weeks
(via the DynamoDB TTL `expiryDate`) with a `cancelledBy` value derived from the
identity id - `primary` when it matches the primary user, `secondary` when it
matches the secondary user. The associated supporter product data record (the
benefit) is deleted immediately.

#### Response:

`204 No Content`

If the `x-identity-id` header is missing, or does not match either user on the
secondary user record, a `400 Bad Request` is returned.

### Delete (reject/cancel) an invitation

#### Request:

DELETE /invitation/{invitationCode}

Headers: 'x-identity-id' - the identity id of the user cancelling/rejecting the
invitation. This is required and must match either the `primaryIdentityId` or
the `secondaryIdentityId` of the invitation.

Example path: /invitation/RpwR62kMnAxe

The invitation is soft deleted: the record is retained for two weeks (via the
DynamoDB TTL `expiryDate`) with a `cancelledBy` value derived from the identity
id - `primary` when it matches the primary user, `secondary` when it matches the
secondary user.

#### Response:

`204 No Content`

If the `x-identity-id` header is missing, or does not match either user on the
invitation, a `400 Bad Request` is returned.
