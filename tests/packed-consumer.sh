#!/usr/bin/env bash
# Exercise normal npm resolution without workspaces, aliases or dependency overrides.
set -euo pipefail
candidate=$(cd "${1:?provide a directory of per-package archives}" && pwd)
react=${2:?provide a supported React version}
consumer=$(mktemp -d)
trap 'rm -rf "$consumer"' EXIT
for folder in "$candidate"/*; do
  (cd "$folder" && shasum -a 256 -c SHA256SUMS)
done
export PACKAGE_ROOT=$PWD
locations=$(node scripts/workspaces.mjs)
export WORKSPACE_PATHS=$locations
cd "$consumer"
echo '{"private":true,"type":"module"}' > package.json
npm install --no-audit --strict-peer-deps --engine-strict --ignore-scripts --no-fund "$candidate"/*/*.tgz "react@$react" "react-dom@$react"
npm ls --all > graph.txt
npm audit --audit-level=info --include=peer --include=optional --include=dev
node --input-type=module <<'NODE'
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const manifest = JSON.parse(readFileSync('package.json'));
const lock = JSON.parse(readFileSync('package-lock.json'));
const root = process.env.PACKAGE_ROOT;
const locations = JSON.parse(process.env.WORKSPACE_PATHS);
const owners = Object.keys(locations);
const selected = JSON.parse(process.env.PACKAGES ?? JSON.stringify(owners));
assert.ok(selected.length && selected.every(name => owners.includes(name)));
const expected = selected.map(name => '@signalsafe/' + name).sort();
const actual = Object.keys(manifest.dependencies).filter(key => manifest.dependencies[key].startsWith('file:'));
assert.deepEqual(actual.sort(), expected);
for (const [name, spec] of Object.entries(manifest.dependencies)) {
  if (!spec.startsWith('file:')) continue;
  const paths = Object.keys(lock.packages).filter(path => path.endsWith('node_modules/' + name));
  assert.deepEqual(paths, ['node_modules/' + name], name);
  assert.match(lock.packages[paths[0]].resolved, /^file:/);
  const archive = readFileSync(spec.slice('file:'.length));
  assert.equal(lock.packages[paths[0]].integrity, 'sha512-' + createHash('sha512').update(archive).digest('base64'));
  const pkg = JSON.parse(readFileSync(paths[0] + '/package.json'));
  assert.equal(pkg.name, name);
  const source = JSON.parse(readFileSync(root + '/' + locations[name.split('/')[1]] + '/package.json'));
  assert.equal(pkg.version, source.version);
  assert.deepEqual(pkg.exports, source.exports);
  for (const entry of Object.keys(pkg.exports)) {
    const path = name + entry.slice(1);
    const target = fileURLToPath(import.meta.resolve(path));
    assert.ok(readFileSync(target).length, path);
    if (/\.[cm]?js$/.test(target)) await import(path);
  }
  console.log(name, pkg.version, 'verified in a clean consumer');
}
NODE
