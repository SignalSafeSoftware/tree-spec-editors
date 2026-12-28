# OIDC publication and trusted-publisher inventory

Read this reference for package publication workflows, trusted-publisher reviews,
or changes to the publishing policy and its CI gates. It supplements, rather
than replaces, the existing zero-findings, dependency and native-coverage policy.

## Scope and evidence

Reconcile the current GitHub organization/repository inventory first. Record each
actual default branch and archived state. Exclude archived repositories and every
RuleAtlas repository from discovery targets, edits, registry administration and
CI package inventories. A removed delegation from an active package to an obsolete
repository is an inventory finding; removing it needs the applicable authority.
Never unarchive a repository to make this policy pass.

Keep three evidence classes separate:

1. **Source policy:** executable verification of checked-in workflows, their
   publisher/caller jobs, permissions, tooling and registry identity contracts.
2. **Observed registry inventory:** all current publisher configurations observed
   through the authenticated registry administration surface, with timestamp,
   observer and complete sanitized evidence. This is a reviewed snapshot.
3. **Publication evidence:** a particular uploaded artifact and its provenance.
   It does not establish that unused or obsolete publisher grants are absent.

Ordinary CI validates source policy and the recorded inventory's configuration.
Actual npm/PyPI publishing also requires a complete inventory observed no more
than **seven days** earlier. Missing, incomplete, future-dated or expired evidence
fails; there is no token-based fallback or emergency skip. An expired snapshot
does not prevent normal source checks, but it blocks publication. A scheduled
credential-free audit also reports expiry. A registry change requires a new full
observation; changing only the timestamp is not a refresh.

### Supported registry access and its limits

[npm's trust API](https://api-docs.npmjs.com/) and
[`npm trust list`](https://docs.npmjs.com/cli/commands/npm-trust/) can enumerate
all trust configurations, but documented access requires package write authority
and interactive two-factor authentication/OTP. It is not a least-privilege
unattended inventory interface. PyPI's supported administration interface is
the project's [Publishing page](https://docs.pypi.org/trusted-publishers/adding-a-publisher/);
its [API catalog](https://docs.pypi.org/api/) has no complete publisher-management
listing interface. PyPI's OIDC token endpoints and per-file integrity API are
not inventory endpoints.

CI therefore validates reviewed snapshots; it does **not** claim to enumerate
live registry settings on every run. There is a finite detection delay between
observations. Never scrape a browser session into CI, extract cookies/tokens,
store a maintainer password or OTP, or mint a publication token to simulate an
inventory read. Use an authorized maintainer's existing signed-in UI or npm's
supported interactive trust listing. A later supported read-only API can be
added without weakening completeness, identity or freshness requirements.

## Source and identity contracts

Each eligible repository owns `.github/publishing-policy.json`. Its reviewed
`publishers` array describes the exact registry/package, owner, repository,
workflow filename, environment and actions authorized for publication. Its
`workflowPolicy` identifies actual publishing jobs, reusable callers and normal
required-check producers. An exact `nonPublishingOidcJobs` inventory preserves
existing Pages/Sonar OIDC jobs separately; new or obsolete exceptions fail. Treat
changes to the expected identities as authority
changes requiring review, rather than regenerating expectations from whatever
the workflow happens to contain.

Run the source-policy CLI from the repository root with `--root .` and
`--policy .github/publishing-policy.json`. The CLI rejects alternate roots and
policy paths before filesystem access and reads from its current working
directory using the fixed policy path. This prevents caller-supplied CLI paths
from selecting an external checkout. Repository-contained document reads also
retain their descriptor-based symlink and traversal protections.

Use `.codex/skills/sonar-code-audit/scripts/verify_publishing.py` in the ordinary
required producer and in the unprivileged publishing source gate. Parse YAML
structure with the declared hash-pinned parser, preserving GitHub's `on` key and
rejecting duplicate keys. Install policy dependencies as hash-pinned binary
distributions with `--only-binary :all:`; there is no source-build fallback in
these reader jobs. Inspect every workflow for publication entrypoints;
do not search only for the literal string `npm publish`. Trace reusable callers,
JavaScript process invocations and repository-owned publish helpers. Unknown or
opaque publication mechanisms require explicit support and tests before use.

- npm/PyPI publishers use short-lived GitHub OIDC and job-scoped
  `id-token: write`, with only the other permissions their workflow needs.
  Reader/check jobs receive no registry credentials or OIDC write authority.
  A reusable caller may need an OIDC permission envelope even when its publish
  input is false; its actual child reader jobs must remain explicitly read-only.
- npm uses a supported GitHub-hosted runner, Node and npm version for trusted
  publishing. Preserve pinned supported tooling and the normal artifact flow.
  No `NPM_TOKEN`, `NODE_AUTH_TOKEN`, npm auth-file secret, password or token
  preflight may become a publishing fallback. Use the **calling workflow** as
  npm's identity when a reusable workflow contains the publish command.
- PyPI's publisher executes directly in the configured top-level workflow with
  the exact `pypi` environment and pinned maintained PyPA publishing action.
  Do not add a `password`, alternate repository URL or token credential. Preserve
  existing artifact-only publisher isolation, immutable artifact selection and
  digest validation; checks run in the read-only producer.
  Platform and Learning must explicitly set `attestations: true` on the pinned
  PyPA action. Only `packages-dir` may accompany it. Reject missing, dynamic,
  disabled or ambiguous settings. Historical publisher snapshots grant no
  authority to these monorepos. Verify each file's provenance independently
  after an authorized release. A source check alone cannot establish it.
- Every actual publisher and publishing reusable caller depends directly on the
  source gate and fresh-inventory gate, and explicitly requires both to succeed.
  `always()`, `!cancelled()`, skipped jobs and partial dependency lists must not
  allow publication after a failed or skipped gate. Source checks in ordinary
  required producers must run as non-optional steps, so an unrequired standalone
  job is not the only enforcement.
- Keep all existing quality, consumer/runtime matrices, artifact guards, tag and
  default-branch protections. Do not dispatch a release to test this policy.
  Data Graph is a private GHCR application, not an npm/PyPI publisher; its GitHub
  token-based GHCR authentication is a distinct supported mechanism. Do not
  invent an npm/PyPI trusted publisher for it.

## Complete observation and refresh

Each publishing repository owns `.github/trusted-publishers.json`, separate from
its expected policy. Observe **every** publisher row for each package through
the authenticated management UI; include extra, obsolete and unknown-provider
rows rather than filtering them out. Inspect the complete table/section and any
pagination. Copy sanitized visible configuration text and the exact management
URL into evidence. Stable publisher IDs should be retained where exposed. Never
include passwords, hidden form values, CSRF tokens, cookies or personal account
data. An expected good row alongside an unwanted row is a failure.

The snapshot contains schema version, exact repository, UTC RFC3339 observation
time, source `authenticated-registry-management-ui`, observer, `complete: true`
and all observed publisher records. Publisher records contain `registry`,
`package`, `owner`, `repository`, `workflow`, `environment`, `permissions`,
`evidence` and optionally `id`. `evidence` contains the management URL and complete
sanitized visible publisher section/table. The expected policy uses the same
identity/action fields, without observed evidence or IDs.

For npm the API-native actions `createPackage`, `createStagedPackage` and
`manageDistTags` correspond to direct publishing, staging and independent tag
management. Record every grant. For PyPI `upload` is a local
capability label for trusted publication, not a claimed per-binding UI permission
list. Standalone npm bindings with an explicit `null` environment restrict the
owner, repository and caller workflow only. Preserve those exact contracts.
Public successor staging requires the protected `npm` environment.
All PyPI bindings require exactly `pypi`; empty, omitted,
`null`, `(Any)`, wildcard and mismatching environments fail. Owner, repository
and workflow never accept wildcards. Additional bindings, including former
`tree-spec-python` identities, fail even when a valid binding remains.

Refresh procedure:

1. Reconcile eligible repositories and actual publishing workflows. Read the
   existing expected contracts before inspecting live settings.
2. Observe complete registry inventories while signed in with existing authorized
   access. If access is unavailable, record the gap; never synthesize observations
   from the expected manifest or from last-upload provenance.
3. Compare every observed row with the reviewed expected contract. Fix an owning
   workflow mismatch or obtain authority for a necessary registry change. A safe
   reduction in access is still an actual setting change; use the applicable
   provider confirmation rules. Do not delete a legitimate publisher to match a
   mistaken contract.
4. Commit the complete sanitized evidence, real observation time and observer.
   Review the changes. Run both source and full inventory validators. Retain
   historical observations in Git history; do not overwrite historical external
   evidence records or fabricate a new observation time.

From the repository root, with the shared hash-pinned requirements installed:

```sh
python .codex/skills/sonar-code-audit/scripts/verify_publishing.py --root . --policy .github/publishing-policy.json --repository SignalSafeSoftware/REPOSITORY
python .codex/skills/sonar-code-audit/scripts/verify_publishers.py --policy .github/publishing-policy.json --inventory .github/trusted-publishers.json --repository SignalSafeSoftware/REPOSITORY
```

The inventory command's `--configuration-only` mode is for ordinary source CI.
Its output explicitly states that freshness was not checked. Never use it in
the publication gate or to claim a current registry audit. Full validation uses
the runner's current UTC time and the fixed seven-day limit. Both modes reject
any future observation, including fractional seconds. Refresh the observation
if clock drift prevents verification.

## Verification and reporting

Mirror the executable verifiers, tests, pinned requirements and this reference
with the canonical sync tool and reviewed previous-resource hashes. Include new
authored checker code in meaningful native line/branch100 coverage and Sonar
production ownership; classify only its test harness as tests. Preserve all
existing risk checks and eligible-file inventories.

Test normal and malicious/boundary cases: duplicate YAML keys, token fallback,
missing OIDC permission, wrong caller workflow/environment, extra publisher,
obsolete repository, wildcard variants, incomplete inventory, missing evidence,
future dates, the exact seven-day boundary and expired evidence. Independently
review the integrated source/CI and forward-test the skill with realistic raw
observations. Run actionlint, appropriate package checks and the actual required
CI; verify default-branch results after any authorized merge.

Report source-policy status separately from observed registry configuration,
observation time/expiry and actual publication status. State unavailable access
and remaining broader scopes explicitly. Source enforcement does not disable a
registry's other account-level authentication mechanisms, and this maintenance
work does not itself authorize a package release or credential revocation.

## Public Yarn rehearsal

Platform, Learning, Simulator, TreeSpec Editors and Content Editors are public
successors with private originals. Rehearsals cannot write to a registry,
request publisher credentials or change grants. Production remains paused.
A merged same-repository PR with one matching label selects a channel. Require
a fresh first-attempt owner dispatch on current main for the exact package,
version and revision. Use prerelease approval for `release:alpha`,
`release:beta` or `release:next` (including rc) and a separate production
approval for `release:stable` (latest). Neither authorizes a registry write.

Use `verify_publishing.py --root . --yarn-stage-pilot --repository OWNER/REPO`
in a required step for the pinned stage-only workflow. A rehearsal-only
workflow uses `--yarn-rehearsal`. Stable staging also requires a separate
revision opt-in and a fresh reservation for the exact candidate, tag and
run number. See the repository README for the staging controls. Neither
mode replaces `--policy` or live inventory checks. Both return only
`hold`, with zero publishers checked, `publish: false` and `staged: false`.
The receipt envelope contains exactly `packages`, `publish`, `revision`,
`runAttempt` and `runId`. Reject additional fields, including staging or
release claims. Keep the published dependency identity in audits, verify
backports in every installation and keep unresolved Sonar findings visible.
Merge exceptions never authorize a release.

For CVE-2026-138148 only, a Safe development-only picomatch 4.0.7 record
requires independent verification of every installed path, the reviewed
backport, consumer archives, guard tests and the complete main analysis.
Bind the exact risk, project, analysis, revision, verified input hashes and
expiry in the authenticated policy as described in Platform's
`docs/private-provenance.md`. Review again on any change, on an upstream fix,
or by 2027-01-02 00:00 UTC, whichever comes first. Reopen when proof lapses.
A Safe entry alone cannot qualify an artifact. Preserve withdrawal checks,
all audit identities and the publication hold.

### Public successor boundary

Use the public repository and owner IDs, the exact caller and protected
main, never an original grant or a private rehearsal signature. Require a
complete run and one same-repository merged PR on the selected revision.
Reject partial selection and occupied versions. Learning must retire the
source-built Page override before any labeled rehearsal. Keep private report
uploads disabled on public runs.

1. **Staging.** Require separate authorization, fresh reviewed grants and
   [stage-only OIDC](https://docs.npmjs.com/trusted-publishers/) for the exact
   workflow and main-only `npm` environment. Disallow direct publishing, tag
   management and token bypass. Verify the exact staging POST to npm before
   sending it once. Require exactly the tested Yarn archive and its Sigstore
   bundle as attachments. Reject redirects and retries. Verify
   the signed SLSA subject, SHA-512, issuer, workflow, source revision, builder,
   run, attempt and transparency evidence against independent trusted inputs.
   Retain the exact request without credentials, its proof and the stage receipt.
2. **Independent review.** Outside CI, repeat signed-request verification.
   With an authenticated maintainer session, match the receipt to a unique
   [npm stage](https://docs.npmjs.com/staged-publishing/#review-a-staged-package)
   in state `staged`. Check its ID, package, version, tag, access, trusted actor
   and creation time against the run. Compare the downloaded archive byte
   for byte with the signed and consumer-tested candidate. The
   [stage API](https://api-docs.npmjs.com/#tag/Stage) can return metadata only.
   If the attachment field is absent, record registry retention as unknown.
   The signed upload establishes provenance for the matching downloaded bytes.
   If attachments are present, require exactly the matching signature. Reject
   empty, malformed, conflicting or extra evidence. Missing upload proof,
   stale evidence or ambiguity blocks approval.
3. **Publication.** Recheck protected main, release label, owner authorization,
   complete checks, live grants and stage identity immediately before approval.
   Only a separately authorized maintainer may approve that single stage
   interactively with npm 2FA. Approval publishes the version immediately.
   Never batch, automate approval or promote a release automatically.
4. **After publication.** Immediately fetch the exact version from npm.
   Require the expected tag, identity, integrity and identical archive bytes.
   Verify the npm registry signature against trusted keys and require both
   [attestations](https://docs.npmjs.com/generating-provenance-statements/).
   Verify the registry publish attestation for that package, version and digest.
   Verify the public build attestation independently against the same signed
   subject, build identity and source claims as the staging review. Compare
   the exact signed payload independently of outer bundle property order.
   Reject conflicting source revisions or a prerelease tagged `latest`.
   Require clean installed consumer checks. Missing, ambiguous or invalid evidence freezes promotion,
   dependent releases and adoption until resolved. A successful CLI exit alone
   cannot establish these checks.

Run the two ESM functions in a trusted maintainer process outside CI.
Call `reviewStage(plan, request, receipt, context)` from `scripts/stage.mjs`.
Use the independently verified plan, original request bytes, stage receipt
and fresh authenticated context. Pin the run ID, expected stage ID, actor
and job time window independently. Never save the session credential.
Retain the returned hold record in trusted storage. After a separately
authorized publication, call `verifyPublished(plan, request, review, stageId)`
from `scripts/registry-evidence.mjs` with that record and the independently
approved stage ID. A successful result still requires consumer checks.
Neither function grants authority to publish or adopt.

### Private npm cutover requirements

This exception to the standalone npm process covers only the private originals of the five
workspaces listed above. Keep the public-source policy and PyPI checks intact.
The following requirements govern a future, separately authorized cutover.
No rehearsal, label, signed hold or historical grant permits a registry write.

**Build provenance.** [npm](https://docs.npmjs.com/trusted-publishers/) cannot
generate native build provenance from private source. For these private builds,
require a protected producer to sign the exact tested archive and its build
record. An independent verifier must reconstruct the record from trusted
inputs and verify the signatures against externally pinned, current,
non-revoked keys before requesting registry access. Bind all of the following.

- Repository and workflow IDs, protected main revision and tree, builder,
  run and first attempt, reviewed build inputs and policy digest
- Package, unused version, channel, exact owner approval, complete successful
  producer and consumer checks, coverage and clean security inventories
- Producer artifact IDs and digests, receipt, file list, SHA-256 and SHA-512
  of the tested tarball, and the exact staging request

Require distinct builder, reviewer and issuer identities, authenticated
timestamps, replay protection and tamper-evident retention outside the build.
An observer signature on a push or a test key cannot authenticate a production
build. Keep source details private and verifiable by authorized reviewers.
This evidence cannot provide public source transparency. If a consumer or
distribution requires publicly verifiable build provenance, block cutover.

**Registry authority.** Use [stage-only OIDC](https://docs.npmjs.com/staged-publishing/)
for an existing package. Require exactly `createStagedPackage` for its sole
reviewed GitHub repository, calling workflow and protected `npm` environment.
Reject direct publication, tag management, additional grants, long-lived credentials,
token fallbacks, unknown approvers and unexpected stages. Require npm 2FA with token publishing disabled.
Verify each package’s maintainers and registry settings through authenticated management
evidence. Refresh the full inventory within seven days and after any change.
Recheck live state at each transfer and approval. Do not create placeholders.

1. Use an isolated GitHub-hosted submitter with pinned Yarn 4.19.0 and
   short-lived package OIDC only. Exclude ambient authentication, fallback
   credentials, untrusted configuration, plugins and package lifecycle code.
   [Yarn repacks the workspace](https://yarnpkg.com/cli/npm/publish). Before
   transport, require byte equality with the tested candidate and the reviewed
   `--staged` POST to `https://registry.npmjs.org/-/stage/package/@signalsafe%2f<slug>`.
   Reject redirects, retries, a direct PUT and any altered metadata or bytes.
2. Record the unique stage ID. Independently download the staged tarball.
   Recheck its exact bytes, digests, publisher, package, version, tag and the
   signed build record. Revalidate the protected revision, label, approval,
   grants, pending stages, clean checks and single-use reservation. Bind the
   stage ID, submitter, approved target and independently verified digests to
   an authenticated, expiring, single-use approval record. The release
   owner must approve only that stage interactively with npm 2FA. This action
   publishes the package. Never batch, auto-approve or delegate approval to CI.
3. Before adoption, verify the separate [registry publish attestation](https://docs.npmjs.com/generating-provenance-statements/),
   registry signature, package identity, version, tag, downloaded bytes and
   clean consumer installs. Keep the private build proof and registry proof
   distinct. Establish support for required proofs before cutover. Missing,
   stale or ambiguous evidence blocks progress. Freeze uncertain transfers
   for reconciliation and stop all dependent releases.

### Rehearsal verification

Platform owns the files in `YARN_SHARED_INPUTS`. Edit them once there. Copy
the reviewed bytes from a clean Platform revision into each successor checkout
at the same paths. Only replace previously verified mirrors. Stop on local
edits or symlinks. No credential or cross-repository fetch is needed in CI.
The trusted verifier checks one shared digest in every checkout. Keep
`scripts/release-policy.mjs` local. Each repository independently pins its
allowed hooks, registry configuration, receipt format and evidence retention.
The report binds both pins in `sourceSha256` by hashing the raw shared digest
followed by the raw profile digest. Refresh dispatch evidence for the final
revision after any change.

The profile binds each workflow and named helper to reviewed contents. If it
changes, inspect the complete diff from the reviewed revision, including local
actions, permission inheritance, credentials, registry selection, lifecycle
hooks, tests and evidence handling. Repeat the offline and consumer checks.
Only after review may the canonical policy adopt a new digest. Never refresh it
automatically from a failure message. A repository copy can change with a PR.
Compare it to the trusted canonical verifier outside that checkout before relying
on its result.

Require the producing jobs as well as the aggregate check. Platform and
Learning use the verification job. Content Editors also needs the Slide job.
Simulator and TreeSpec Editors check policy during planning and replay the
archives tested by their consumer jobs.

Test the final Yarn archive in independent consumers. Verify SHA-256 and npm
SHA-512 integrity, then require exact archive bytes on replay. Bind downloads
to producer artifact IDs and the receipt hash in the same run and attempt.
A file list, pack replay and dry run do not establish the bytes of a future
registry request, publisher grants or provenance. Keep publication disabled.
