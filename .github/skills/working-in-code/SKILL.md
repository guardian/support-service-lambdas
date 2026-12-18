---
name: working-in-code
description: Use when accessing Guardian CODE AWS, Salesforce, Zuora, Identity, Stripe, or related service APIs. Covers sandbox verification, credential handling and safe writes.
---

# Working in CODE

Verify the target environment before service calls. Use the relevant CODE connection below and
start with a read-only check. Don't fall back to PROD if a CODE connection or lookup fails.
Follow any stricter environment constraints in the calling skill.

Keep API keys, passwords, session and OAuth tokens out of chat, shell history, logs and recipes.
Use only test data. Published test cards and test tokens and non-secret CODE fixture IDs may be
shared; credentials and tokens generated for a specific fixture must not be shared.

## Connections

- **AWS:** Use the local `membership` profile in `eu-west-1`. Check that the resource is for CODE
  before reading or writing. For expired credentials, denied AWS access or grant changes, follow
  [code-credential-access](../code-credential-access/SKILL.md).
- **Salesforce:** Avoid direct access if the task has a supported CODE service path. If needed,
  verify the named connection is the expected CODE org and `Organization.IsSandbox` is true,
  then check permissions for the intended writes. In a browserless devcontainer, use browser
  login on the host and interactive token import as described in the
  [Salesforce CLI login reference](https://developer.salesforce.com/docs/atlas.en-us.sfdx_cli_reference.meta/sfdx_cli_reference/cli_reference_org_commands_unified.htm).
  Never ask the user to paste a token into chat.
- **Zuora:** Prefer [`ZuoraClient.create('CODE')`](../../../modules/zuora/src/zuoraClient.ts).
  Otherwise follow its [credential loader](../../../modules/zuora/src/auth/oAuthCredentials.ts)
  and [CODE endpoint selection](../../../modules/zuora/src/utils/common.ts). Verify the tenant
  with a read-only request without displaying credentials.
- **Identity:** Use the [CODE Identity client](../../../modules/identity/src/identityClient.ts)
  with the approved credential for the calling service. Verify the test Identity before using
  it. Send `x-identity-id` with the verified Identity on every request to a CODE membership
  account API Gateway Lambda.
- **Stripe:** Follow the [CODE support-workers Stripe config and gateway mapping](https://github.com/guardian/support-frontend/blob/HEAD/support-workers/src/typescript/services/stripe.ts)
  for the checkout being tested. Verify Stripe test mode and the matching CODE Zuora gateway
  before using both services together.

## Approve and verify writes

Before writing, show which CODE records will be created or changed, which will be reused, and
any side effects. Ask for approval once. Proceed through the approved steps without asking
again unless the plan changes. Stop if required access or approval is missing.

Read back each write to verify the expected result. If a step fails, stop and report what's
known to exist. If a write's outcome is uncertain, read back before retrying; don't automatically
start over. For a Lambda HTTP 500, include the request ID if available, the UTC timestamp, and a
direct link to the affected CODE CloudWatch log group (e.g.
[holiday-stop-api-CODE](https://eu-west-1.console.aws.amazon.com/cloudwatch/home?region=eu-west-1#logsV2:log-groups/log-group/$252Faws$252Flambda$252Fholiday-stop-api-CODE)).
