#!/usr/bin/env bash
# Use the same checked archives as the clean peer consumers. Never run package hooks.
set -euo pipefail
export CANDIDATES="${1:?candidate directory required}"
export TARGET="${2:-}"
REVISION=$(git rev-parse HEAD)
export REVISION
test "$REVISION" = "${GITHUB_SHA:-$REVISION}"
node scripts/plan.mjs release | cmp - coverage/release-plan.json
for dir in "$CANDIDATES"/*; do
  tar -xOf "$dir"/*.tgz package/package.json > "$dir/packed.json"
done
node scripts/workspaces.mjs > coverage/workspaces.json
for slug in $(jq -r 'keys[]' coverage/workspaces.json); do
  npm view --prefer-online "@signalsafe/$slug" versions --json --registry=https://registry.npmjs.org > "coverage/$slug.versions.json"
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
    versions: Object.fromEntries(Object.keys(read('coverage/workspaces.json')).map(
        (slug) => [slug, read('coverage/' + slug + '.versions.json')],
    )),
    tags: readFileSync('coverage/tags.txt', 'utf8').split('\n'),
});
console.log(JSON.stringify(receipt, null, 2));
NODE
