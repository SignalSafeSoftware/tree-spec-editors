# TreeSpec Editors

This repository groups related packages for coordinated changes and verification. Each package keeps its public npm identity, license and independent version. TreeSpec and TreeSpec Assessment remain independent. The original repositories retain authority over releases and Pages.

Publishing remains paused. This successor preserves the import history with sanitized commit IDs. Original signatures apply only to the private originals, which must remain private.

| Package | Imported version | Imported toolchain | Reviewed snapshot |
| --- | --- | --- | --- |
| [@signalsafe/tree-spec-editor](packages/editor/react/) | 0.6.0 | npm@11.21.2 | `28e2e14e` |
| [@signalsafe/tree-spec-editor-core](packages/core/) | 0.2.8 | yarn@4.19.0 | `0ec7b4cb` |
| [@signalsafe/tree-spec-editor-react](packages/canvas/react/) | 0.4.1 | npm@11.21.2 | `138fe03b` |
| [@signalsafe/tree-spec-editor-theme-bootstrap](packages/theme/bootstrap/) | 0.3.22 | npm@11.21.2 | `db5332d9` |

The root workspace list defines the library directories. `node scripts/workspaces.mjs` resolves their stable package names for CI, coverage and consumer checks. Package selection and proposed tags use the npm name without its scope, independent of directory depth. Keep imports on published subpaths and avoid reaching into sibling source trees.

## Verify changes

Use a full clone. The import commit has every recorded [source commit](upstreams.json) as a parent. The audit checks the original publisher policies from those objects. A shallow checkout cannot supply that evidence.

Use Node 24 and Corepack from this directory. Yarn 4.19.0 installs every library listed in the root `package.json` from the root lockfile. The node-modules linker resolves matching sibling versions locally. Keep registry-compatible ranges in published manifests. Build the prerequisites before running an individual package’s checks.

```sh
corepack enable
yarn install --immutable --mode=skip-build
yarn lint
yarn build:workspaces
yarn workspaces foreach -A run typecheck
yarn dedupe --check
yarn npm audit --all --recursive
npm run audit:dependencies
node --test tests/audit-dependencies.test.mjs tests/rehearse.test.mjs scripts/plan.test.mjs
node scripts/plan.mjs changed "$(git merge-base HEAD main)"
node scripts/plan.mjs release
```

Use a full base commit ID in place of the merge-base expression when no local main exists. With no base, the planner selects the entire family. It follows direct, transitive, test and example consumers. Shared changes select all packages.

Run library scripts with `yarn workspace @signalsafe/tree-spec-editor-core typecheck` or from the owning directory with `yarn typecheck`. The root npm audit adapter uses npm 11.21.2 to check every registry version in the Yarn lock, including optional packages for other platforms. It creates its advisory inventory in a temporary directory.

[Prepare the patched matcher](docs/dependency-patches.md#isolated-npm-fixtures) at the repository root first. On Node 24, install the standalone registry consumer with `npm ci --prefix packages/editor/react/showcase --ignore-scripts --engine-strict --strict-peer-deps` before running the gallery suite. The showcase exercises published packages independently of workspace links. Keep the separate React 18 qualification installs outside the workspace.

The [verification workflow](.github/workflows/ci.yml) builds each supported Node lane and passes the Node 24 archives to clean React 18 and 19 consumers. It checks installed identity, exports, runtime imports and dependency resolution. It verifies the reports against [the coverage inventory](sonar-coverage.json). Protected main pushes and manual main runs require a provisioned SonarCloud project, the PACKAGES_SONAR_TOKEN scan secret and a project-specific SONAR_READ_TOKEN with Browse permission. Keep the `sonar-verification` environment restricted to protected main.

Pull requests and develop pushes run without a credentialed environment. Only protected main can transfer the reviewed coverage reports to a fresh analysis runner. Bind verification to the reviewed successor repository ID. Use `sonar-verification` during private preparation and `public-sonar-verification` after public transition. Restrict each environment to protected main. Use distinct project-scoped scanner and reader credentials and rotate both before expiry. Keep detailed inventory artifacts private.

## Rehearse releases

Use the [registry baseline](docs/release-baseline.md) for version decisions and the [Pages handoff](docs/pages-migration.md) for site verification. The original repositories retain all publishing and deployment authority.

Run `node scripts/plan.mjs release SLUG` to inspect one package or omit the slug for dependency order. In **Package verification**, dispatch protected main with an optional unscoped package slug. A selected package gets an independent receipt and must accept the published versions of any omitted prerequisites. Leave the input blank to rehearse the full family in order. The input never reduces tests, audits or Sonar coverage.

Download `rehearsal-<run>-<attempt>` and the corresponding `candidate-<slug>-<sha>` artifacts within seven days. Match the artifact ID and digest in the producer job summary. The rehearsal checks the producer run ID and attempt, revision, manifest inside the hashed archive and npm’s latest integrity against the reviewed baseline. Rerun the full workflow when retrying across attempts. The receipt records the proposed package tag, sibling resolutions, npm occupancy, previous release, SHA-256 and SHA-512 integrity. **Occupied** versions need a new version even if rebuilt bytes differ. **Unpublished** means only that the version was absent when queried. Receipts always say `publish: false` and can exist for failed runs.

### Cutover gates

**Keep the public publishers active.** Keep the original workspace private. Before
handoff, review disclosure and align each package’s repository URL and workspace
directory with the approved source. Verify its archive and OIDC binding together.

1. Reconcile newer upstream changes. Use a reviewed version PR to update only the intended packages, dependency floors, exact pins and root lock. Rebuild and verify the resulting archives in clean peers and real consumers. Require the protected main revision, complete passing checks, full coverage and clean Sonar inventories. A staging merge exception cannot authorize release.
2. Before a separately approved handoff, inventory every live npm publisher and review the [OIDC requirements](.codex/skills/sonar-code-audit/references/publishing-enforcement.md). Prepare one protected release path per selected package with a fixed repository, calling workflow and environment. Require source policy and a complete authenticated inventory at most seven days old directly on every publisher. Reject missing, additional or stale grants. Only the isolated publisher job may request an OIDC token. Never give registry credentials to build or audit jobs.
3. At handoff, coordinate a single writer for each package. Recheck the unused version and immutable `<slug>/v<version>` tag against the remote and bind it to the reviewed commit. Verify artifact ID, run attempt, GitHub digest and receipt hashes. Apply the private npm policy below. Disable lifecycle scripts and require identical staged bytes. Verify registry bytes, attestations, source commit, tag, workflow and a clean registry install before continuing to dependents.

### Abort and rollback

Before handoff, abandon the rehearsal and keep using the original repository. After a partial handoff, stop dependent releases and preserve the run, tags, receipts and registry evidence. If authority changed, restore the previous reviewed binding under separate approval, verify the complete live inventory again and ensure only one writer remains. Restore consumers to their last verified manifests and locks, then repeat immutable installation, audits and host checks. For a published defect, issue a corrected fresh version. Never reuse a version, move a release tag or delete a published archive. Roll back sites separately using the Pages handoff.

## Label-controlled Yarn 4 releases (paused)

The public workflow can replay a single consumer-tested archive on protected
main. The candidate is public for one day. Keep ordinary verification at
`none` with a blank candidate. No rehearsal can stage, publish, or grant npm
access. [Release controls](.codex/skills/sonar-code-audit/references/publishing-enforcement.md#public-successor-boundary)
require a separate cutover before registry writes.

1. Apply exactly one release label to a same-repository version PR. Use an unused
   version. A label alone cannot start a release.
2. Merge the PR. While its merge is the tip of protected `main`, the release
   owner (`denverprogrammer`, GitHub ID `13615806`) starts the existing verification
   workflow on `main`. Choose **release_approval** from the table and enter the
   exact **release_candidate**, for example `@signalsafe/example@1.2.3-beta.0`.
   Leave any package filter at its default. This single dispatch approves that
   revision and version, including when the owner authored the PR.
3. After the complete checks and Sonar inventory pass, the release job verifies
   the current PR label, channel, version, revision and same-attempt receipt. A
   rerun cannot reuse approval. Start a new run if anything changes.

| PR label | Version | Approval | Registry tag |
| --- | --- | --- | --- |
| `release:alpha` | `X.Y.Z-alpha.N` | prerelease | `alpha` |
| `release:beta` | `X.Y.Z-beta.N` | prerelease | `beta` |
| `release:next` | `X.Y.Z-next.N` or `X.Y.Z-rc.N` | prerelease | `next` |
| `release:stable` | `X.Y.Z` | production | `latest` |

Ordinary verification uses **none** and a blank candidate. The required source
check is also available locally after installing the policy requirements.

```sh
python .codex/skills/sonar-code-audit/scripts/verify_publishing.py --root . --yarn-stage-pilot --repository SignalSafeSoftware/tree-spec-editors
```

On Node 24, npm defines the allowed package contents. Yarn 4.19.0 packs them
offline and reports the proposed registry, access, tag and file list in a dry
run. The pack step compares every file with the npm input and permits only JSON
formatting differences in the manifest. Independent npm consumers install the
final Yarn archives on React 18 and 19 and verify SHA-512 integrity against
each installed package lock entry.

The receipt binds the tested archives by SHA-256 and SHA-512 integrity. Replay
requires identical compressed bytes, even for equivalent file contents. An
approved replay downloads one candidate and its receipt by separate IDs from
the verification job, verifies the receipt hash and rejects occupied versions.
The source check covers the reviewed workflow set and rehearsal helpers.
Changes require review against the shared policy before updating its digest.

A successful rehearsal cannot prove what a live Yarn request would send or
supply publisher evidence or provenance. Publishing remains paused.

### Stage a candidate for independent review

Leave `stage_candidate` off for verification. Only the `stage_package` job can
request npm OIDC. Stable staging remains disabled unless separately authorized
for the exact protected main revision. The workflow cannot approve an npm stage.

1. Review the candidate manifest, update its source fingerprint after review
   and verify every release check. Stable candidates require numeric registry
   dependency ranges without prereleases or local references. Reassess the
   picomatch backport before January 2, 2027 UTC or earlier on upstream changes.
2. Confirm the main-only `npm` environment, maintainers and every
   [publisher registration](.github/stage-policy.json) through authenticated
   npm settings. Require only `createStagedPackage`, 2FA without bypass, an
   empty queue and independent readback outside CI. Never put tokens in variables.
3. Reserve one run with repository variable `NPM_STAGE_REVIEW`. Its JSON must
   contain the exact `revision`, `candidate` (scoped name and version), `channel`
   (`latest` or the workflow’s pinned `beta`), and the next workflow run
   `number` as a decimal string. Include the complete `inventory` observed by
   `denverprogrammer` less than one hour before both checks. Set
   `tokenBypassDisabled`, `queueEmpty` and `independentReadbackReady` to true
   only after verifying them. No other fields are allowed.
4. For authorized stable staging only, set repository variable
   `NPM_PRODUCTION_STAGING_SHA` to that exact commit. Use `release:stable` and
   `production`. For the pinned beta use `release:beta` and `prerelease`.
   Alpha and next are rehearsal only. The owner must explicitly select
   `stage_candidate` on a fresh dispatch with all packages checked. Both jobs
   replay the approval and exact archive. Yarn submits the verified signed
   request once. Clear the reservation and any staging SHA after the attempt.
   Reconcile uncertain outcomes with npm before another attempt.
5. Retain the one-day proof and digest. Independently run
   [reviewStage](scripts/stage.mjs) against the signed request and authenticated
   stage download. Verify the ID, publisher, package, version, time, tag, access
   and exact bytes. Compare any returned signature. Record unavailable signature
   retention explicitly. Recheck grants and the patch review before approval.

**Approving a stage publishes it.** Wait for separate authorization. After
approval use [verifyPublished](scripts/registry-evidence.mjs) with the original
request, independent review and selected stage ID. Check the registry tag,
archive, signatures, attestation and build provenance against the signed
request. Compare the submitted and public signature bytes independently.
Verify fresh consumer installs and update the reviewed stable baseline before
another release. Keep dependent releases and adoption blocked until checks pass.
