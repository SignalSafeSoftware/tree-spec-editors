# Development rules

## Scope

`@signalsafe/tree-spec-editor` is the UI-kit agnostic editor shell: inspector, nodes, issues, appearance and toolbar panels, plus modals. It composes `tree-spec-editor-react` and `tree-spec-editor-core`. Styling is supplied by `@signalsafe/tree-spec-editor-theme-bootstrap` or the host through the semantic `graph-editor-*` class names in `src/ui/editorClasses.ts`.

- No react-bootstrap or Bootstrap runtime dependency (`tests/package-dependencies.test.ts` and `tests/import-without-react-bootstrap.test.ts` enforce it).
- Add host behavior as an optional prop or render slot with a default that preserves current output. Pair every new class name with theme CSS and a test. Follow `../../../.codex/skills/editor-extension-points/SKILL.md` and `../../../.codex/skills/react-solid-principles/SKILL.md`.
- Hosts must not need CSS `:has()` or ordering hacks to reshape package markup; add the capability here instead (for example `collapsibleChoices`).
- Keep the `@signalsafe/*` dependency ranges on the current minors.

## Quality gates

Run `npm run audit:dependencies` at the workspace root. In this package run `yarn lint`, `yarn typecheck`, `yarn test:coverage`, `yarn build` and `yarn smoke:package`. On Node 24, install the [showcase](showcase/README.md) before coverage and also run `yarn showcase:build` and `yarn showcase:test`. The coverage command includes native configuration contracts and per-file runtime/tooling/gallery checks. The existing Node 22 `LIBRARY_TESTS_ONLY=1` cohort verifies library/tooling; Node 24 owns the complete gallery cohort. `smoke:package` installs the actual packed editor and its checked-in qualified Canvas archive through normal strict npm resolution. It checks every shipped declaration and real public canvas/panel/hook JSX with `exactOptionalPropertyTypes: true` and `skipLibCheck: false`; actual renderer/provider behavior stays covered by runtime/browser checks; the isolated React 18 CI cohort repeats this check. Runtime peer ranges remain registry-portable; unpublished candidate archives do not establish a registry release.

## Releases

Follow `../../../.codex/skills/ecosystem-release/SKILL.md`. Document new props in `README.md` and `CHANGELOG.md`. Never tag, publish or push without explicit user approval.

See the [family verification rules](../../../AGENTS.md) for coverage, audit and publication gates.
