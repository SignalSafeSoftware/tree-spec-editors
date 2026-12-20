# TreeSpec graph editor Pages

The gallery hosts the shared `learning-react` scenario graph composition as a development-only consumer. It uses the same content chrome, TreeSpec canvas/panels, rich text, key editing, outcome colors and current-draft preview as the reviewed scenario editor; it does not copy that editor or add learning dependencies to the runtime package. Publish foundational packages and learning-react first, then install the published gallery dependency and deploy this Page.

The private showcase is an independent npm project requiring Node 24. The runtime library keeps its existing Node 22/24 matrix and has no learning package dependency. From `packages/editor/react`, run `npm ci --prefix showcase --ignore-scripts --engine-strict --strict-peer-deps`, `npm --prefix showcase run build`, and `npm --prefix showcase test`. The final gallery lock must be generated from published registry packages after the target Learning React release is available.

Install the showcase before running the editor shell’s Node 24 coverage. Node 22 CI runs library/build-guard tests separately from this
Node 24 demonstration cohort. Vite serves the pinned minimalist JSONEditor distribution and Ace locally, including the JSON worker and both licenses.
The Source view needs code mode without schema validation. The build checks every distributed asset against its locked package and rejects the full JSONEditor script.
The npm install still includes Ajv and uri-js through JSONEditor. Keep auditing the full lockfile.

The gallery cohort is published Learning React 0.6.1, TreeSpec Editor 0.6.0,
Canvas 0.4.1 and Content Editor 0.1.21. The gallery lock is generated through
normal npm registry resolution. [Artifact provenance](artifact-provenance.json)
records the verified served archives and publication identities; it does not
claim this gallery revision has completed its own build, browser or deployment checks.
The failed unpublished Learning React 0.6.0 tag remains immutable and is not a
gallery dependency. Historical candidate archives remain separate evidence and
do not supply the deployed gallery. The root
Content Editor override references this host's declared dependency, keeping one
compatible editor runtime throughout the gallery.
