# Development rules

## Scope

`@signalsafe/tree-spec-editor-react` is the React Flow canvas and editor hooks built on `@signalsafe/tree-spec-editor-core`. It owns canvas nodes, edges, selection, history and autosave hooks. Inspector panels, modals and toolbars belong to `tree-spec-editor`; stylesheets belong to `tree-spec-editor-theme-bootstrap`.

- UI-kit agnostic: emit semantic `graph-editor-*` class names and slots; never import react-bootstrap or ship CSS here.
- Host needs go through optional props, render slots or class hooks, not host-specific branches. Follow `../../../.codex/skills/editor-extension-points/SKILL.md` and `../../../.codex/skills/react-solid-principles/SKILL.md`.
- Keep `@signalsafe/tree-spec` and `@signalsafe/tree-spec-editor-core` on the current minor ranges so consumers resolve one copy of each.

## Quality gates

After building the linked editor core, run `yarn lint`, `yarn typecheck`, `yarn build`, `yarn test:coverage`, `yarn docs:check` and `yarn smoke:package` on Node 22 and 24. Coverage includes runtime, authored smoke/release tools, the documentation preview and native executable configuration. The shared Python verifier has its own isolated 100% branch-coverage report; required CI reconciles every eligible tracked source with its native report and exact-revision Sonar evidence. Update the pinned version assertion in `tests/package-metadata.test.ts` when bumping.

## Releases

Follow `../../../.codex/skills/ecosystem-release/SKILL.md`. Never tag, publish or push without explicit user approval.

See the [family verification rules](../../../AGENTS.md) for coverage, audit and publication gates.
