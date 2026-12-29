# @signalsafe/tree-spec-editor-theme-bootstrap 0.4.0 candidate

This CSS-only candidate targets `@signalsafe/tree-spec-editor@0.7.0`. It keeps the `./styles.css` export, Bootstrap tokens and
semantic classes. Card-body and choice-inspector insets now shrink in narrow
containers so native select values remain readable at 200% text size. Wide
panels and flush bodies retain their existing spacing.

Use the [TreeSpec Editors verification and release workflow](https://github.com/SignalSafeSoftware/tree-spec-editors#readme).
Verify the packed stylesheet, choice headers and Info tables in Chromium at
320, 430 and 1280 pixels with 100% and 200% text. The stable candidate requires
its own reviewed build, independent archive and provenance checks, and a separate
npm approval. This note records preparation only. Hosts opt into 0.4.0 explicitly.

## Historical standalone work

The standalone release guides and archive seals apply only to their original
versions. They grant no publishing authority for this candidate.

- **0.3.22** was the provisional version for the narrow-panel layout change and
  its packed browser tests. The coordinated monorepo candidate is 0.4.0.
- **0.3.21** consolidated the choice-toggle selector, added lockfile auditing
  and bounded CI runtimes. Its archive and seal remain unchanged.
- **0.3.9** documented the standalone trusted-publishing migration using
  GitHub Actions OIDC and immutable release tags.
- **0.3.8** prepared choice-inspector, modal, information-panel and toolbar
  spacing changes based on 0.3.7 for the 0.5.0 editor.
