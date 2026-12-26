# Private TreeSpec Editors artifact evidence

This records which bytes an observer checked for a completed, protected TreeSpec Editors main push. It can record a failed run. A valid observation always carries `publish: false`. It grants no registry access, clears no findings and cannot replace the [private build and registry proofs](../.codex/skills/sonar-code-audit/references/publishing-enforcement.md#private-npm-cutover-requirements). Keep all inputs and outputs private, including the signed statement. They identify private builds.

Use reviewed copies of these tools from the TreeSpec Editors root. Keep the reader separate from the offline observer. Use Node 24, Git at `/usr/bin/git` with `--no-lazy-fetch`, a complete local Git object database for the reviewed revision, and Info-ZIP at `/usr/bin/unzip`. The observer needs no packages, GitHub login, registry token or network. Use fresh paths under a private directory outside Git. Never run code supplied inside the artifacts.

## Collect from GitHub

Use an authorized read-only GitHub CLI session. Set `REVISION`, `RUN` and `ATTEMPT` from a separate review of the protected main push, and `BUNDLE` to a new directory. Collect before the seven-day artifact expiry.

```sh
umask 077
node --input-type=module -e '
  import {collect} from "./scripts/collect-tree-spec-editors.mjs";
  console.log(collect(...process.argv.slice(1)));
' "$BUNDLE" "$REVISION" "$RUN" "$ATTEMPT"
```

Record the printed SHA-256 of the context as `CONTEXT_PIN` through an authenticated channel separate from the bundle. Confirm the immutable repository and workflow IDs, commit, tree, run, attempt and six GitHub artifact IDs and digests with the trusted reader. Never learn a trust pin from an unverified bundle. Transfer the entire directory to the offline observer. Retain an independent copy for verification. Discard incomplete collections.

## Observe offline

A one-time local rehearsal generates a disposable Ed25519 key in memory. The command writes only the public key and signed statement to a new directory. Keep the printed public-key fingerprint separately as `KEY_PIN`. A disposable key proves continuity only for a recipient who trusts that fingerprint.

```sh
node scripts/private-provenance.mjs observe "$BUNDLE" "$CONTEXT_PIN" "$OUTPUT"
```

For a separately controlled private observer, use the following commands instead. Pre-pin the authorized Ed25519 public key's DER SubjectPublicKeyInfo SHA-256 from a trusted record. Use a dedicated observation key, check its validity and revocation externally and stop if unknown. Keep the signing service isolated from CI. Use a new request file.

```sh
node scripts/private-provenance.mjs request "$BUNDLE" "$CONTEXT_PIN" "$REQUEST"
```

The observer must independently reconstruct and compare the request, verify the source identity, package subjects and actual run outcome, and authorize only TreeSpec Editors's private rehearsal predicate. Sign the exact binary [DSSE pre-authentication encoding](https://github.com/secure-systems-lab/dsse/blob/master/protocol.md) with Ed25519. Return the public DER file and raw 64-byte signature. TreeSpec Editors never needs the external private key.

```sh
node scripts/private-provenance.mjs attach "$BUNDLE" "$CONTEXT_PIN" "$OUTPUT" "$PUBLIC_DER" "$KEY_PIN" "$SIGNATURE"
```

## Verify independently

Use the trusted context and key pins, the retained inputs and the matching Git objects. A verifier reconstructs the [in-toto statement](https://github.com/in-toto/attestation/blob/main/spec/v1/statement.md) and verifies the detached signature. A mismatch exits nonzero. Never retry by substituting values from the failed evidence.

```sh
node scripts/private-provenance.mjs verify "$BUNDLE" "$CONTEXT_PIN" "$OUTPUT" "$KEY_PIN"
```

The subjects are all four Yarn tarballs. The reader collects each package candidate by slug and revision. Because the candidate name alone does not identify an attempt, the observer checks the embedded run ID, attempt, revision and checksums, including coverage reports listed by the source revision. Partial reruns that reuse a previous attempt’s package cannot be signed.

The statement binds package names, byte counts, digests, package identities, source inputs, producer ZIPs, receipt and Sonar report. It relies on the reviewed workflow for package internals and consumer checks. The observer verifies file identity without executing or reinstalling package code. A signature does not independently establish builder identity, current branch state, signing time, release eligibility or signer revocation. Preserve both pins and the review record in separate trusted storage. Repeat collection and review for every new revision or attempt.

## Verify a private transfer

Publishing stays paused. A push observation cannot authorize a dispatch. For an owner-approved rehearsal, collect a successful first attempt on current protected `main` before the one-day candidate expiry. Use the exact `release_candidate` and the corresponding prerelease or production approval. Leave the optional `package` selector empty so all four editor packages are present. A single-package rehearsal cannot satisfy this profile.

On the separate reader, use [`collectDispatch(directory, revision, runId)`](../scripts/collect-tree-spec-editors.mjs). Retain the returned context digest independently. Check the merged PR, current labels, full job list and producer identities against the approved run. Transfer the complete private bundle to the verifier. Include the revision and first parent in its trusted Git object database.

Install the reviewed [family adapter](../scripts/tree-spec-editors-evidence.mjs) and its imports independently of the candidate. Use the [Platform authority and operating requirements](https://github.com/SignalSafeSoftware/platform/blob/499310a21f8bceb5e085e76361c1a9caa83bcaf5/docs/private-provenance.md#single-use-private-transfer-verification) at that exact commit. Pin the installations and policy outside the checkout. Never load signer code, keys or policy from an artifact or run signing services in CI.

The trusted host supplies Platform’s `authority` from `scripts/private-decision.mjs` and `metadata` from `scripts/transfer.mjs`. Bind the policy to `tree-spec-editors`, the reviewed context, inputs, file list, coverage scope, withdrawals and complete `dispatchInput(directory, policy, metadata).evidence`. The reader alone cannot authorize a transfer. The host provides the independent policy digest, policy loader, live observer, three separate signing services and protected persistent ledger required by Platform.

```js
const verifier = privateTransfer(directory, { authority, metadata }, services);
const proof = await verifier.issue(capturedRequest);
const result = await verifier.redeem(proof, capturedRequest);
```

Capture the final Yarn 4.19.0 request before transport without credentials or network access. The adapter rereads the exact tested bytes for each operation. Reject changed evidence, incomplete checks and open risks. A successful verification consumes the proof once and returns `hold`, `publish: false` and `staged: false`. Never send the request or retry a claimed decision.
