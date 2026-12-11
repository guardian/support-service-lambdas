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
Normal PR CI still runs; the workflow never merges the PR.

## Test it

From the repository root:

```bash
pnpm --filter ./buildcheck test
pnpm --filter ./buildcheck update-dependencies --dry-run
bash .github/scripts/publishBuildcheckDependencies.test.sh
actionlint .github/workflows/update-buildcheck-dependencies.yml
```

The dry run queries npm but doesn't write files. For an end-to-end test, first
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
included in the rollout; otherwise close the test PR. Once tested, enable the
weekly schedule by adding a cron entry under `on.schedule` (e.g. `41 8 * * 3`,
Wednesday at 08:41 UTC, separate from the mise update).

## Credentials and troubleshooting

Set the Actions secret `BUILDCHECK_UPDATE_TOKEN` to a fine-grained PAT scoped to
this repository with **Contents: read and write** and **Pull requests: read and
write**. Only the publishing step uses it. When rotating, replace the secret,
verify a test branch run that pushes a PR, then revoke the old token. The default
`GITHUB_TOKEN` ordinarily does not trigger PR CI.

Check the Actions summary for updates, an unchanged proposal, or an obsolete PR
that was closed. A failed discovery or validation step leaves any existing PR
alone. A report of an uneven AWS release without any proposed bumps appears in
the summary without opening a PR. No alert is configured for missing scheduled runs.

References: [GitHub workflow dispatch](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/manually-running-a-workflow),
[workflow-triggering rules](https://docs.github.com/en/actions/how-tos/writing-workflows/choosing-when-your-workflow-runs/triggering-a-workflow#triggering-a-workflow-from-a-workflow),
and [pnpm install](https://pnpm.io/cli/install).
