# Releasing @signalsafe/tree-spec-editor

Use the [TreeSpec Editors workflow](https://github.com/SignalSafeSoftware/tree-spec-editors/blob/main/.github/workflows/ci.yml) and [monorepo release controls](https://github.com/SignalSafeSoftware/tree-spec-editors#label-controlled-yarn-4-releases-paused). The [standalone instructions](https://github.com/SignalSafeSoftware/tree-spec-editors/blob/6ecbbb18344e875b0980d1b27f54d860466504d1/packages/editor/react/RELEASING.md) are historical.

1. Verify the package version, sibling ranges, packed consumers, security audits and coverage. Use ordinary verification with no release inputs for a rehearsal.
2. For a stable release, verify the exact reviewed version and `release:stable` label on the merged PR. Require successful protected main checks and Sonar analysis, a current trusted publisher review and explicit owner authorization before staging.
3. Verify the staged archive, signatures and provenance against the same workflow attempt before a separate npm approval. After publication verify the served archive and attestations, run clean consumer checks and update the [release baseline](https://github.com/SignalSafeSoftware/tree-spec-editors/blob/main/docs/release-baseline.md) before downstream adoption.
