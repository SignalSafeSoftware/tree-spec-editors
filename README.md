# TreeSpec Editors

This repository groups related packages for coordinated changes and verification. Each package keeps its public npm identity, license and independent version. TreeSpec and TreeSpec Assessment remain independent. The original repositories still own releases and Pages.

| Package | Imported version | Imported toolchain | Upstream commit |
| --- | --- | --- | --- |
| [@signalsafe/tree-spec-editor](packages/editor/react/) | 0.6.0 | npm@11.21.2 | [`dc31cc65`](https://github.com/SignalSafeSoftware/tree-spec-editor/commit/dc31cc65dc4ff25bd2d2628cd92184ca520848c0) |
| [@signalsafe/tree-spec-editor-core](packages/core/) | 0.2.8 | yarn@4.19.0 | [`b3844e88`](https://github.com/SignalSafeSoftware/tree-spec-editor-core/commit/b3844e8849f4f6d7e8f8cae1ab01f088820fea6e) |
| [@signalsafe/tree-spec-editor-react](packages/canvas/react/) | 0.4.1 | npm@11.21.2 | [`9d6717c0`](https://github.com/SignalSafeSoftware/tree-spec-editor-react/commit/9d6717c06cea879cb3752db62bbe9584f24c09ec) |
| [@signalsafe/tree-spec-editor-theme-bootstrap](packages/theme/bootstrap/) | 0.3.22 | npm@11.21.2 | [`9c4851fb`](https://github.com/SignalSafeSoftware/tree-spec-editor-theme-bootstrap/commit/9c4851fb9ffad830aa5a9bfc1093b5e45cb64893) |

The root workspace list defines the library directories. `node scripts/workspaces.mjs` resolves their stable package names for CI, coverage and consumer checks. Package selection and proposed tags use the npm name without its scope, independent of directory depth. Keep imports on published subpaths and avoid reaching into sibling source trees.

## Verify changes

Use a full clone. The import commit has every recorded [source commit](upstreams.json) as a parent. The audit checks the original publisher policies from those objects. A shallow checkout cannot supply that evidence.

Use Node 24 and Corepack from this directory. Yarn 4.19.0 installs every library listed in the root `package.json` from the root lockfile. The node-modules linker resolves matching sibling versions locally. Keep registry-compatible ranges in published manifests. Build the prerequisites before running an individual package’s checks.

```sh
corepack enable
yarn install --immutable --mode=skip-build
yarn build:workspaces
yarn dedupe --check
yarn npm audit --all --recursive
npm run audit:dependencies
node --test tests/audit-dependencies.test.mjs scripts/plan.test.mjs
node scripts/plan.mjs changed "$(git merge-base HEAD main)"
node scripts/plan.mjs release
```

Use a full base commit ID in place of the merge-base expression when no local main exists. With no base, the planner selects the entire family. It follows direct, transitive, test and example consumers. Shared changes select all packages.

Run library scripts with `yarn workspace @signalsafe/tree-spec-editor-core typecheck` or from the owning directory with `yarn typecheck`. The root npm audit adapter uses npm 11.21.2 to check every registry version in the Yarn lock, including optional packages for other platforms. It creates its advisory inventory in a temporary directory.

On Node 24, install the standalone registry consumer with `npm ci --prefix packages/editor/react/showcase --ignore-scripts --engine-strict --strict-peer-deps` before running the gallery suite. The showcase exercises published packages independently of workspace links. Keep the separate React 18 qualification installs outside the workspace.

The [verification workflow](.github/workflows/ci.yml) builds each supported Node lane and passes the Node 24 archives to clean React 18 and 19 consumers. It checks installed identity, exports, runtime imports and dependency resolution. It verifies the reports against [the coverage inventory](sonar-coverage.json). Main pushes and manual branch runs require a provisioned SonarCloud project, the PACKAGES_SONAR_TOKEN scan secret and a project-specific SONAR_READ_TOKEN with Browse permission. Dispatch verification on a reviewed branch before merging. Pull request runs receive no scan credentials.

## Coordinate releases

Run `node scripts/plan.mjs release tree-spec-editor` to inspect one package or omit the name to order the family. Select all changed prerequisites explicitly for a partial release. Check recorded dependency ranges against the candidate versions. The output describes independent proposed tags and always returns `publish: false`. A matching seal identity alone cannot verify an archive.

Before switching owners, reconcile any newer upstream commits. Verify full CI, exact-revision Sonar findings, package compatibility, protections and dependency alerts. Rehearse a release with fresh versions, immutable archive digests and the intended consumers. Never republish an existing version. Replace the standalone publisher binding only after explicit approval, using a reviewed npm OIDC inventory and a protected workflow. Verify registry provenance and consumer installation before retiring any old path.

For rollback before cutover, continue on the original repositories. The original tag and release instructions apply only there. No workflow here can publish or deploy.
