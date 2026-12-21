## IAM Policies

This CDK-only handler defines Janus grants. The Local Development grant
supports routine non-PROD work. For agent access limits and approved
exceptions, see the [CODE credential access skill](../../.github/skills/code-credential-access/SKILL.md).

This gives additional safety due to lower trust with the local machine (for any reason, including AI agents or
phishing/compromise)

PROD resources/logs access should only be gained when specifically needed, through a short term credential.

### Developing

Do a PR as normal and once in PROD, the policy will be updated for everyone getting fresh credentials.

### Using CODE

For testing, you can deploy iam-policies to CODE using either riff-raff or `pnpm update-stack`

This will add a "Local Development CODE (for testing the policy itself)" role in Janus which will be available to anyone
who has the main policy.

Afterwards use `pnpm delete-stack` (or the aws console) to remove the stack therefore cleaning up the permission from
everyone's Janus home page.

### pnpm update-stack credential clash workaround

Note: At the moment, the dev credential doesn't allow cloudformation updates.  If you want to use `pnpm update-stack`
you will need to either refetch admin credentials, or fetch them as "membershipAdmin" or similar, and temporarily change
the `aws cloudformation update-stack` command in `update-stack.sh` to use `membershipAdmin` instead of `membership`.
