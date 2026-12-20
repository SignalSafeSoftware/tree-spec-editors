import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { ownerOf, packages, paths, read } from './workspaces.mjs';

const git = { win32: String.raw`C:\Program Files\Git\cmd\git.exe` }[process.platform] ?? '/usr/bin/git';
const compareNames = (left, right) => left.localeCompare(right, 'en');
const gitFiles = (...args) =>
    execFileSync(git, args, { encoding: 'utf8' }).split('\0').filter(Boolean);
const runtime = ['dependencies', 'optionalDependencies', 'peerDependencies'];
const testInputs = [...runtime, 'devDependencies'];
const names = [...packages.keys()].sort(compareNames);

function internal(pkg, groups) {
    return groups.flatMap((kind) =>
        Object.entries(pkg[kind] ?? {})
            .filter(([name]) => packages.has(name))
            .map(([name, range]) => {
                assert(typeof range === 'string' && range.trim(), `Invalid constraint for ${name}`);
                return { name, range, kind, version: packages.get(name).pkg.version };
            }),
    );
}

function changed(base) {
    const all = names.map((name) => packages.get(name).slug);
    if (!base || /^0{40}$/.test(base)) return all;
    assert.match(base, /^[a-f\d]{40}$/i, 'Expected a full base commit SHA');
    // --no-renames keeps both sides of a move. NUL delimiters preserve unusual filenames.
    const files = [
        ...gitFiles('diff', '--name-only', '--no-renames', '-z', base, '--'),
        ...gitFiles('ls-files', '-z', '--others', '--exclude-standard'),
    ];
    const affected = new Set();
    for (const path of files) {
        const slug = ownerOf(path);
        if (!slug) return all;
        affected.add(slug);
    }
    // Examples and showcases consume siblings independently of the library's public contract.
    const consumers = new Map(names.map((name) => [packages.get(name).slug, new Set()]));
    function connect(slug, pkg) {
        for (const edge of internal(pkg, testInputs)) {
            consumers.get(packages.get(edge.name).slug).add(slug);
        }
    }
    for (const { slug, pkg } of packages.values()) connect(slug, pkg);
    for (const path of gitFiles(
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
        '--',
        'packages/*/*/package.json',
    )) {
        const owner = ownerOf(path);
        if (owner && existsSync(path) && path !== paths[owner] + '/package.json') {
            connect(owner, read(path));
        }
    }
    // Set iteration visits each newly discovered consumer once, even across test-only cycles.
    for (const slug of affected) {
        for (const consumer of consumers.get(slug)) affected.add(consumer);
    }
    return [...affected].sort(compareNames);
}

function release(selected) {
    // CVE-2026-138148: these line terminators evade globstar exclusions in picomatch 4.0.7.
    // Check the entire checkout before the build matrix, even for a single package.
    const files = gitFiles('ls-files', '-z', '--cached', '--others', '--exclude-standard');
    assert(!files.some((file) => /[\r\n\u2028\u2029]/u.test(file)), 'Line terminator in repository path');
    const ordered = new Map();
    const visiting = new Set();
    function visit(name) {
        if (ordered.has(name)) return;
        assert(!visiting.has(name), `Release dependency cycle at ${name}`);
        visiting.add(name);
        const { dir, slug, pkg } = packages.get(name);
        const requires = internal(pkg, runtime);
        for (const edge of requires) visit(edge.name);
        visiting.delete(name);
        const file = `${dir}/release-artifact.json`;
        const seal = existsSync(file) ? read(file) : null;
        ordered.set(name, {
            name,
            version: pkg.version,
            tag: `${slug}/v${pkg.version}`,
            requires,
            // Metadata agreement is not verification of the built archive.
            seal: seal && {
                version: seal.version,
                matchesIdentity: seal.name === name && seal.version === pkg.version,
            },
        });
    }
    for (const name of names) visit(name);
    const requested = new Set(selected.map((slug) => `@signalsafe/${slug}`));
    for (const name of requested) assert(ordered.has(name), `Unknown package: ${name}`);
    const entries = [...ordered.values()].filter(
        ({ name }) => !requested.size || requested.has(name),
    );
    return { publish: false, packages: entries };
}

const [command, ...args] = process.argv.slice(2);
assert(
    command === 'release' || (command === 'changed' && args.length <= 1),
    'Usage: node scripts/plan.mjs changed [baseSHA] | release [package ...]',
);
console.log(JSON.stringify(command === 'changed' ? changed(args[0]) : release(args)));
