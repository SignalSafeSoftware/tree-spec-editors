# TreeSpec graph editor Pages

The gallery hosts the shared `learning-react` scenario graph composition as a development-only consumer. It uses the same content chrome, TreeSpec canvas/panels, rich text, key editing, outcome colors and current-draft preview as the reviewed scenario editor; it does not copy that editor or add learning dependencies to the runtime package. Publish foundational packages and learning-react first, then install the published gallery dependency and deploy this Page.

[Prepare the patched matcher](../../../../docs/dependency-patches.md#isolated-npm-fixtures) at the repository root first. The private showcase is an independent npm project requiring Node 24. The runtime library keeps its existing Node 22/24 matrix and has no learning package dependency. From `packages/editor/react`, run `npm ci --prefix showcase --ignore-scripts --engine-strict --strict-peer-deps`, `npm --prefix showcase run build`, and `npm --prefix showcase test`. The final gallery lock must be generated from published registry packages after the target Learning React release is available.

Install the showcase before running the editor shell’s Node 24 coverage. Node 22 CI runs library/build-guard tests separately from this
Node 24 demonstration cohort. The read-only Source view uses the existing Ace runtime, JSON worker and search extension.
The showcase supplies Ace through Content Editor’s host constructor (`JSONEditor`), limited to read-only code mode.
The build verifies local Ace assets and license against the lockfile installation and rejects a JSONEditor asset directory.
Keep auditing the full lockfile.

The gallery targets Learning React 0.7.0, TreeSpec Editor 0.6.0,
Canvas 0.4.1 and Content Editor 0.2.0. The gallery lock is generated through
normal npm registry resolution. [Artifact provenance](artifact-provenance.json)
records the verified served archives and publication identities; it does not
claim this gallery revision has completed its own build, browser or deployment checks.
The failed unpublished Learning React 0.6.0 tag remains immutable and is not a
gallery dependency. Historical candidate archives remain separate evidence and
do not supply the deployed gallery.

The graph editor uses standalone controls and does not need Puck. Learning React
and Slide Editor accept the same Content Editor version, so the gallery can use
normal npm resolution. The build rejects Puck and flat anywhere in the lockfile.
