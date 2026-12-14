# Automated Buildcheck dependency updates

[Update Buildcheck dependencies](update-buildcheck-dependencies.yml) proposes new exact
versions for the dependencies owned by [Buildcheck](../../buildcheck/data/dependencies.ts).
It waits seven days after publication and stays within the current major (minor for
`0.x`). It skips prereleases and deprecated dependencies. Root dependencies and
pnpm overrides are not changed. Packages in `awsClients(...)` share a pin and
only bump to a release published for the whole group. If some group members
have a newer eligible release, the PR and Actions summary explain what blocked
it. `@aws-sdk/util-dynamodb` and `@aws-sdk/credential-provider-node` are published
on separate version lines and advance independently.

The workflow regenerates managed manifests, refreshes the lockfile, and passes
Buildcheck validation before creating or refreshing a single PR per target branch.
It runs Mondays at 09:23 UTC, one hour after the mise updater, and can also be
dispatched manually. Normal PR CI still runs; the workflow never merges the PR.

## Test it

From the repository root:

```bash
pnpm --filter ./buildcheck test
pnpm --filter ./buildcheck update-dependencies --dry-run
bash .github/scripts/publishBuildcheckDependencies.test.sh
actionlint .github/workflows/update-buildcheck-dependencies.yml
```

The dry run queries npm but doesn't write files. The workflow sets `COOLDOWN_DAYS`
to `7`; local dry runs and applies also default to seven days. Set
`COOLDOWN_DAYS` to a non-negative whole number to override it locally.

For an end-to-end test, first
register the workflow file on the default branch. If testing before the rollout
PR merges, that registration needs a separate bootstrap change on the default
branch. Then dispatch it on a trusted test branch with at least one older
Buildcheck pin and matching generated files and lockfile:

```bash
gh workflow run update-buildcheck-dependencies.yml --ref my-test-branch
```

The `[TEST: my-test-branch]` PR targets `my-test-branch` and uses
`automation/buildcheck-dependencies-for/my-test-branch` as its head. Check that
only the expected pins and generated files changed, `CI-Typescript` starts, and
a second run doesn't push an identical update. If the test branch is the rollout
branch, merge the generated PR into it only if you want the first batch of bumps
included in the rollout; otherwise close the test PR.

## Credentials and troubleshooting

The publishing step reuses the mise updater's `TOOLCHAIN_UPDATE_TOKEN` Actions
secret. It needs **Contents: read and write** and **Pull requests: read and
write** on this repository. Follow the [mise token rotation instructions](updateToolVersions.md#how-to-rotate-the-token)
and verify that both workflows can publish before revoking the old token. The
default `GITHUB_TOKEN` ordinarily does not trigger PR CI.

Check the Actions summary for updates, an unchanged proposal, or an obsolete PR
that was closed. A failed discovery or validation step leaves any existing PR
alone. A report of an uneven AWS release without any proposed bumps appears in
the summary without opening a PR.

## Google Chat failure alerts

This workflow and the [mise updater](update-tool-versions.yml) post a link to the
failed run attempt in the SR Devs Google Chat space when a **scheduled** run fails.
Successful runs and manual runs don't post. Missed scheduled runs aren't detected.

Create an [incoming webhook in Google Chat](https://developers.google.com/workspace/chat/quickstart/webhooks)
and store its URL as the `SR_DEVS_WEBHOOK_URL` repository Actions secret. If an
alert fails to send, check the **Notify SR Devs in Google Chat** job for details.
Delivery retries transient failures; a retry can produce a duplicate if Chat
accepted the first request but its response was lost.

Validate both callers and the shared workflow with `actionlint`. To exercise
delivery without paging the team, save a test-space webhook as a separate
repository Actions secret, `SR_DEVS_TEST_WEBHOOK_URL`. In the caller on a test
branch only, change the `notify-failure` secret mapping to:

```yaml
secrets:
  SR_DEVS_WEBHOOK_URL: ${{ secrets.SR_DEVS_TEST_WEBHOOK_URL }}
```

Temporarily allow manual failures to notify on that branch and dispatch a run
that deliberately fails. Verify the alert opens the failed attempt, then discard
the test-only changes. Don't replace the production secret.

References: [GitHub workflow dispatch](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/manually-running-a-workflow),
[workflow-triggering rules](https://docs.github.com/en/actions/how-tos/writing-workflows/choosing-when-your-workflow-runs/triggering-a-workflow#triggering-a-workflow-from-a-workflow),
and [pnpm install](https://pnpm.io/cli/install).
