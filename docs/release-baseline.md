# TreeSpec Editors release baseline

The [reviewed baseline](release-baseline.json) pins the published archive SHA-256 and source commit for each `@signalsafe` package.

[Core 0.3.0](https://www.npmjs.com/package/@signalsafe/tree-spec-editor-core/v/0.3.0) was published on 2026-12-29 from [the monorepo workflow](https://github.com/SignalSafeSoftware/tree-spec-editors/actions/runs/52455104398). Its npm signature, publication attestation, build provenance and archive matched the reviewed release. Keep the standalone seals below as historical evidence.

[React canvas 0.5.0](https://www.npmjs.com/package/@signalsafe/tree-spec-editor-react/v/0.5.0) was published on 2026-12-29 from [the monorepo workflow](https://github.com/SignalSafeSoftware/tree-spec-editors/actions/runs/52466445468). The public archive matched the staged bytes. The npm signature, publication attestation and signed build provenance were verified.

[Editor shell 0.7.0](https://www.npmjs.com/package/@signalsafe/tree-spec-editor/v/0.7.0) was published on 2026-12-29 from [the monorepo workflow](https://github.com/SignalSafeSoftware/tree-spec-editors/actions/runs/52479005021). The public archive matched the staged bytes. The npm signature, publication attestation and signed build provenance were verified.

[Bootstrap theme 0.4.0](https://www.npmjs.com/package/@signalsafe/tree-spec-editor-theme-bootstrap/v/0.4.0) was published on 2026-12-29 from [the monorepo workflow](https://github.com/SignalSafeSoftware/tree-spec-editors/actions/runs/52489780613). The public archive matched the staged bytes. The npm signature, publication attestation and signed build provenance were verified.

## Original publisher snapshot

On 2026-12-19 the workspace versions matched the original repositories' main manifests. The [import revisions](../upstreams.json) identify the source snapshots imported into staging.

| Original publisher run | npm latest | Staging | Next compatible patch to rehearse |
| --- | --- | --- | --- |
| [Core](https://github.com/SignalSafeSoftware/tree-spec-editor-core/actions/runs/47079227311/attempts/1) | 0.2.8 | 0.2.8 | 0.2.9 |
| [Canvas](https://github.com/SignalSafeSoftware/tree-spec-editor-react/actions/runs/49918896366/attempts/1) | 0.4.1 | 0.4.1 | 0.4.2 |
| [Editor](https://github.com/SignalSafeSoftware/tree-spec-editor/actions/runs/49925341497/attempts/1) | 0.6.0 | 0.6.0 | 0.6.1 |
| [Bootstrap theme](https://github.com/SignalSafeSoftware/tree-spec-editor-theme-bootstrap/actions/runs/47217329278/attempts/2) | 0.3.21 | 0.3.22 | 0.3.22 |

These patch numbers were available at review time. Recheck npm and immutable tags before selecting a version. The original publishers used `v<version>` in separate repositories. Reserve `<package-slug>/v<version>` for a future authorized cutover.

## Reconciling the seals

- The [theme seal](../packages/theme/bootstrap/release-artifact.json) records the standalone **0.3.21** archive. The [narrow-panel spacing changes](../packages/theme/bootstrap/docs/current-release-candidate.md) prepared under 0.3.22 shipped in 0.4.0.
- The [Core seal](../packages/core/release-artifact.json) records a [later rebuild](https://github.com/SignalSafeSoftware/tree-spec-editor-core/commit/ea4a63fd00eae51e8bd8e540f1b69ef4e95bde09) with digest `d0d34f30…`. The [original 0.2.8 tag](https://github.com/SignalSafeSoftware/tree-spec-editor-core/blob/v0.2.8/release-artifact.json) and npm both identify `6d85961a…`. Preserve both records and use a fresh version for the next Core archive.
- Canvas and Editor seals match the registry bytes for their respective versions. Neither seal authorizes a rebuilt staging archive.

Keep TreeSpec external. Verify Core first, then Canvas, then Editor. Align the Core and Canvas dependency floors with the versions required by the new code, including the Editor's exact Canvas development pin. Qualify the CSS-only theme independently and exercise it with the combined editor.

## Reviewing the evidence

In a clean npm consumer, install the exact baseline versions with strict peers and scripts disabled. Run `npm audit signatures --json --include-attestations`. For each package, verify the npm publish and SLSA subjects against the downloaded tarball's SHA-512 and npm integrity. Compare the archive SHA-256 with the corresponding baseline entry. Verify the repository, `ci.yml` workflow, ref, run and commit against the signed build provenance. Check the resolved commit against the baseline and any `gitHead` present in the npm manifest. Use the original tag seals only for the historical standalone releases.

All four passed these checks with npm 11.21.2. The original workflows were active. This evidence covers past releases only. Recheck current trusted-publisher grants separately and review each new archive before publication.
