#!/usr/bin/env bash
# Use the same checked archives as the clean peer consumers. Never run package hooks.
set -euo pipefail
export CANDIDATES="${1:?candidate directory required}"
export TARGET="${2:-}"
REVISION=$(git rev-parse HEAD)
export REVISION
if [[ ${GITHUB_ACTIONS:-} == true ]]; then
  : "${GITHUB_RUN_ID:?}" "${GITHUB_RUN_ATTEMPT:?}" "${GITHUB_SHA:?}"
fi
test "$REVISION" = "${GITHUB_SHA:-$REVISION}"
node scripts/plan.mjs release | cmp - coverage/release-plan.json
node scripts/workspaces.mjs > coverage/workspaces.json
for slug in $(jq -r 'keys[]' coverage/workspaces.json); do
  curl --proto '=https' --fail --silent --show-error --retry 3 "https://registry.npmjs.org/@signalsafe%2f$slug" |
    jq -e --arg name "@signalsafe/$slug" 'select(.name == $name) | ."dist-tags".latest as $latest |
      {latest: $latest, versions: (.versions | keys), integrity: .versions[$latest].dist.integrity}' > "coverage/$slug.registry.json"
done
git tag --list > coverage/tags.txt
node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs';
import { read } from './scripts/workspaces.mjs';
import { rehearse } from './scripts/rehearse.mjs';
const receipt = rehearse({
    plan: read('coverage/release-plan.json'),
    baseline: read('docs/release-baseline.json'),
    directory: process.env.CANDIDATES,
    revision: process.env.REVISION,
    selected: JSON.parse(process.env.PACKAGES),
    target: process.env.TARGET,
    runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    registry: Object.fromEntries(Object.keys(read('coverage/workspaces.json')).map(
        (slug) => [slug, read('coverage/' + slug + '.registry.json')],
    )),
    tags: readFileSync('coverage/tags.txt', 'utf8').split('\n'),
});
console.log(JSON.stringify(receipt, null, 2));
NODE
