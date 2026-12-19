import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

export const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

// Package identities survive directory moves. Only declared libraries own files,
// including their independently installed examples and showcases.
export const paths = Object.create(null);
export const packages = new Map();
for (const dir of read('package.json').workspaces) {
    assert.match(dir, /^packages(?:\/[a-z0-9][a-z0-9-]*)+$/);
    const manifest = dir + '/package.json';
    assert.equal(realpathSync(manifest), resolve(manifest));
    const pkg = read(manifest);
    assert.match(pkg.name, /^@signalsafe\/[a-z0-9][a-z0-9-]*$/);
    assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[a-z\d-]+(?:\.[a-z\d-]+)*)?$/i);
    assert(!packages.has(pkg.name), 'Duplicate workspace identity');
    const slug = pkg.name.slice('@signalsafe/'.length);
    paths[slug] = dir;
    packages.set(pkg.name, { slug, dir, pkg });
}
assert(packages.size, 'No package manifests');
assert.deepEqual(new Set(Object.keys(paths)), new Set(Object.keys(read('upstreams.json'))));

const roots = Object.entries(paths);
export function ownerOf(file) {
    return roots.find(([, dir]) => file.startsWith(dir + '/'))?.[0];
}
for (const [, dir] of roots) assert(!ownerOf(dir), 'Overlapping workspace roots');

if (import.meta.main) console.log(JSON.stringify(paths));
