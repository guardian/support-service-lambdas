---
name: guardian-rulebook
description: Consult Guardian's integration rules when designing or reviewing changes, and suggest rulebook additions when someone describes a Guardian-specific constraint or supported exception in Zuora or another integration.
---

# Guardian Rulebook

1. Read the relevant rule before deciding what the code needs to handle. Start
   with the [Guardian Rulebook README](../../../handlers/guardian-rulebook/README.md).
   For payment failure, read the [Guardian policy](../../../handlers/guardian-rulebook/src/paymentFailure/rules.ts)
   and the [Zuora payment states](../../../handlers/guardian-rulebook/src/paymentFailure/paymentStates.ts)
   separately: what the data means is not the same as what Guardian supports.
2. Distinguish **expected**, **supported exceptions**, and **known or unknown
   gaps**. Known gaps are violations, not supported exceptions. Handle
   supported exceptions or document their agreed handoff. Mark unexplored
   cases as not assessed; don't silently assume they're impossible.
3. Check the latest approved aggregate report when an assumption changes the
   design or the safeguards. Ask an authorised developer for approved
   aggregate evidence; do not access the PROD publisher or warehouse directly.
   Check its `asOfDate`, observation window, scope, and coverage. Missing
   counts and breakdowns are not zeros, and absence from a bounded
   report does not prove a case cannot occur. Payment failure itself is a
   usual state; the rule concerns how long it stays unresolved.
4. If the report is unavailable, stale, or inconclusive, say so. Use the
   checked-in evidence and ask the billing owner before making a consequential
   new assumption. Do not pull raw PROD rows or customer identifiers into the
   session as a fallback.

## Spot candidate rules during other work

When someone describes a durable Guardian-specific constraint or supported
exception, check the rulebook even if they haven't asked about it. For example,
"Guardian doesn't reset the payment-failure clock on retry" is a rule;
"this Direct Debit is still pending" is a single observation. Don't suggest
rules for vendor defaults, one-off incidents, or tentative ideas.

If the rule is missing or differs from what's documented, briefly suggest
adding or clarifying it without interrupting the current task. State what
code can assume, when the rule applies, and any known exceptions. Label
unverified assumptions as candidates. Don't edit the rulebook unless the
developer asks you to.
