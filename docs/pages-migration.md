# TreeSpec Editors Pages handoff

The original [TreeSpec Editor site](https://signalsafesoftware.github.io/tree-spec-editor/)
serves the [showcase](../packages/editor/react/showcase/) at `/tree-spec-editor/`.
Core, Canvas and the Bootstrap theme have no separate Pages sites. The Canvas
documentation preview is a package verification target.

The original [Pages workflow](https://github.com/SignalSafeSoftware/tree-spec-editor/blob/b13d842da65bae9b7f534e21ea567ec735cb146d/.github/workflows/pages.yml)
builds the library and the isolated gallery, then deploys `showcase/dist`
through the `github-pages` environment on main pushes or manual main dispatch.
Pull requests only verify the build. Account for automatic main deployments
before changing anything in the original repository.

## Rehearse without deploying

After the [root workspace build](../README.md#verify-changes), use Node 24
and npm 11.21.2 from the repository root.

```sh
set -e
cd packages/editor/react/showcase
npm ci --engine-strict --strict-peer-deps --ignore-scripts
npm run build
node node_modules/@playwright/test/cli.js install chromium
npm test
```

The showcase uses [published packages](../packages/editor/react/showcase/artifact-provenance.json)
from its own lock, including theme 0.3.21. Verify the
[staged theme and other candidates](release-baseline.md) separately. The build
checks project-relative HTML links and the vendored JSONEditor files against
the locked dependency. The browser suite runs at the preview root. Also serve
`dist/` under `/tree-spec-editor/` without a root fallback. Verify the request
node renders, the graph can be edited and Source opens. Check all local chunks,
styles, icons and font URLs. The gallery also requests Google Fonts.

On 2026-12-19, staging revision `c73d0c2` passed all five browser tests.
The graph rendered at the nested path and all 93 local files passed HTTP
content checks. The live HTML and its 58 directly referenced assets matched
the local build byte for byte. This comparison excludes lazy assets outside
the HTML and remote fonts.

## Phase 4E switch and rollback

1. Obtain separate Pages approval and recheck the current production settings,
   deployment and source. Save the last good static artifact and digest before
   the switch. The observed [production run](https://github.com/SignalSafeSoftware/tree-spec-editor/actions/runs/50518048200)
   used `b13d842da65bae9b7f534e21ea567ec735cb146d`.
2. Keep the original repository as the HTTPS serving endpoint. Review the
   exact public files and digest built from the approved revision. Coordinate
   the existing automatic trigger so only one production writer can deploy.
   Transfer only the verified static output through that protected owner.
   Keep deployment credentials out of staging and npm publishers unchanged.
3. Confirm the live path, graph, Source and asset responses. If any check
   fails, stop the handoff, restore the retained artifact through the original
   Pages owner and verify the restored URL and digest. Resume the original
   workflow before accepting further changes.
