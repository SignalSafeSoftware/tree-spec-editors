#!/usr/bin/env bash
set -euo pipefail
policy=.codex/skills/sonar-code-audit/scripts
python -m coverage run --rcfile=/dev/null --branch --source="$policy" --omit='*/test_verify_*.py' -m unittest discover -s "$policy" -p 'test_verify_*.py'
python -m coverage report --rcfile=/dev/null --fail-under=100
mkdir -p coverage
python -m coverage xml --rcfile=/dev/null -o coverage/sonar-policy.xml

# The source commits are parents of the migration. Their publisher approvals
# belong only to the original repositories and cannot confer a new grant.
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
node - <<'NODE' > "$scratch/sources"
const assert = require('node:assert/strict');
const inputs = require('./upstreams.json');
const { ownerOf, paths } = require('./scripts/workspaces.mjs');
const { execFileSync } = require('node:child_process');
const tracked = execFileSync('git', ['ls-files', '-z', '--', 'packages/*/package.json'], { encoding: 'utf8' });
const manifests = new Set(tracked.split('\0').filter(Boolean));
for (const file of manifests) assert(ownerOf(file), `Unregistered package manifest: ${file}`);
for (const [name, sha] of Object.entries(inputs)) {
  assert(manifests.has(paths[name] + '/package.json'), `Missing tracked manifest for ${name}`);
  assert.match(name, /^[a-z][a-z0-9-]+$/);
  assert.match(sha, /^[a-f0-9]{40}$/);
  console.log(name, sha);
}
NODE
while read -r package revision; do
  git merge-base --is-ancestor "$revision" HEAD
  mkdir "$scratch/$package"
  git archive "$revision" | tar -xf - -C "$scratch/$package"
  (
    scripts="$PWD/$policy"
    cd "$scratch/$package"
    git init -q -b snapshot
    git add -f -- .
    args=(--policy .github/publishing-policy.json --repository "SignalSafeSoftware/$package")
    python "$scripts/verify_publishing.py" --root . "${args[@]}"
    python "$scripts/verify_publishers.py" --inventory .github/trusted-publishers.json --configuration-only "${args[@]}"
  )
done < "$scratch/sources"
