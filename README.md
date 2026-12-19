# TreeSpec Editors

This repository groups related packages for coordinated changes and verification. Each package keeps its public npm identity, license, version and lockfile. TreeSpec and TreeSpec Assessment remain independent. The original repositories still own releases and Pages.

| Package | Imported version | Toolchain | Upstream commit |
| --- | --- | --- | --- |
| [@signalsafe/tree-spec-editor](packages/tree-spec-editor/) | 0.6.0 | npm@11.21.2 | [`dc31cc65`](https://github.com/SignalSafeSoftware/tree-spec-editor/commit/dc31cc65dc4ff25bd2d2628cd92184ca520848c0) |
| [@signalsafe/tree-spec-editor-core](packages/tree-spec-editor-core/) | 0.2.8 | yarn@4.19.0 | [`b3844e88`](https://github.com/SignalSafeSoftware/tree-spec-editor-core/commit/b3844e8849f4f6d7e8f8cae1ab01f088820fea6e) |
| [@signalsafe/tree-spec-editor-react](packages/tree-spec-editor-react/) | 0.4.1 | npm@11.21.2 | [`9d6717c0`](https://github.com/SignalSafeSoftware/tree-spec-editor-react/commit/9d6717c06cea879cb3752db62bbe9584f24c09ec) |
| [@signalsafe/tree-spec-editor-theme-bootstrap](packages/tree-spec-editor-theme-bootstrap/) | 0.3.22 | npm@11.21.2 | [`9c4851fb`](https://github.com/SignalSafeSoftware/tree-spec-editor-theme-bootstrap/commit/9c4851fb9ffad830aa5a9bfc1093b5e45cb64893) |

## Verify changes

Use a full clone. The import commit has every recorded [source commit](upstreams.json) as a parent. The audit checks the original publisher policies from those objects. A shallow checkout cannot supply that evidence.

Run the planner with Node 24 from this directory.

```sh
node --test scripts/plan.test.mjs
node scripts/plan.mjs changed "$(git merge-base HEAD main)"
node scripts/plan.mjs release
```

Use a full base commit ID in place of the merge-base expression when no local main exists. With no base, the planner selects the entire family. It follows direct, transitive, test and example consumers. Shared changes select all packages.

Run the [verification workflow](.github/workflows/ci.yml) commands inside each selected package. Use the pinned package manager and install nested examples from their own locks. A shared root install would change the tested peer versions. The workflow builds each supported Node lane and passes the Node 24 archives to clean React 18 and 19 consumers. It checks installed identity, exports, runtime imports and dependency resolution. It verifies the reports against [the coverage inventory](sonar-coverage.json). Main pushes and manual branch runs require a provisioned SonarCloud project, the PACKAGES_SONAR_TOKEN scan secret and a project-specific SONAR_READ_TOKEN with Browse permission. Dispatch verification on a reviewed branch before merging. Pull request runs receive no scan credentials.

## Coordinate releases

Run `node scripts/plan.mjs release tree-spec-editor` to inspect one package or omit the name to order the family. Select all changed prerequisites explicitly for a partial release. Check recorded dependency ranges against the candidate versions. The output describes independent proposed tags and always returns `publish: false`. A matching seal identity alone cannot verify an archive.

Before switching owners, reconcile any newer upstream commits. Verify full CI, exact-revision Sonar findings, package compatibility, protections and dependency alerts. Rehearse a release with fresh versions, immutable archive digests and the intended consumers. Never republish an existing version. Replace the standalone publisher binding only after explicit approval, using a reviewed npm OIDC inventory and a protected workflow. Verify registry provenance and consumer installation before retiring any old path.

For rollback before cutover, continue on the original repositories. The original tag and release instructions apply only there. No workflow here can publish or deploy.
