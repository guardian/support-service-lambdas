---
name: code-credential-access
description:
  Use when limited agent AWS credentials cannot perform a justified CODE task,
  or when proposing or reviewing changes to an agent or developer IAM grant.
---

# CODE credential access

Agent credentials are CODE-only by default. PROD access may be granted only
for read access to data that is guaranteed never to contain PII or other
sensitive information. The source and publishing controls must enforce that
boundary; finding no sensitive data in a sample is not enough. Restrict the
grant to the specific approved objects or prefix.

The approved PROD exceptions are:

- `s3:GetObject` on the non-PII Zuora product catalogue at
  `s3://gu-zuora-catalog/PROD/Zuora-PROD/catalog.json`.
- Listing and reading aggregate reports under `s3://gu-guardian-rulebook/PROD/reports/`
  through the dedicated grant documented in the
  [Guardian Rulebook skill](../guardian-rulebook/SKILL.md).

Customer data must never be accessible to a developer LLM.

## How developers get credentials

[`iam-policies`](../../../handlers/iam-policies/README.md) defines Janus grants
using `GuDeveloperPolicyExperimental` in `cdk/lib/iam-policies.ts`. Have the
developer get Janus **Local Development** credentials and paste them in to a
separate terminal in the devcontainer.

## When a command returns AccessDenied

1. Record the denied action, the exact resource, and why the task needs it.
   Check `cdk/lib/iam-policies.ts` for a suitable existing Janus grant. If there
   is one, ask the developer to fetch the correct credentials.
2. If no grant fits, propose only the missing actions on the exact resources.
   A proposed PROD exception must meet the read-only and data requirements
   above and be documented here if approved. Use a dedicated function or class for a
   specific task.
3. Put the change in `cdk/lib/iam-policies.ts` in a **separate PR** from the
   feature that needs it. Explain who needs access and what the grant excludes.
   Check that the synthesized policy stays within the permitted scope.
4. For complex CODE grants, the developer can deploy `iam-policies` to CODE and
   fetch temporary credentials in Janus to verify what the grant allows and denies.
   Use those credentials **only to test the policy**, not to carry out the task
   that needed it. A successful CODE test does not replace review. The CODE
   stack should be dropped by the developer once testing is complete.
5. Before using the new grant for its intended task, get another developer's
   review and wait for the PR to be merged and `iam-policies` deployed to PROD.
   The developer then fetches fresh credentials for the released grant.
   Deploying the policy via PROD does not broaden the grant's resource scope.
   The agent must not deploy the policy or grant itself access.
