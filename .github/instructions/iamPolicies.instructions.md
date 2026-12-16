---
applyTo: 'cdk/lib/iam-policies.ts'
---

When reviewing developer or agent IAM grants, apply the
[CODE credential access skill](../skills/code-credential-access/SKILL.md). Flag
any agent grant that reaches PROD outside the skill's documented scope as a
high-severity finding. Check the resources actually permitted, including
wildcard matches and indirect access. The stage that deploys the policy is not
the stage of the resources it grants access to.
