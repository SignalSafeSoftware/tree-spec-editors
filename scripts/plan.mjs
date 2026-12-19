import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const git = { win32: String.raw`C:\Program Files\Git\cmd\git.exe` }[process.platform] ?? '/usr/bin/git';
const compareNames = (left, right) => left.localeCompare(right, 'en');
const gitFiles = (...args) =>
    execFileSync(git, args, { encoding: 'utf8' }).split('\0').filter(Boolean);
const runtime = ['dependencies', 'optionalDependencies', 'peerDependencies'];
const testInputs = [...runtime, 'devDependencies'];
const packages = new Map();
for (const entry of readdirSync('packages', { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = entry.name;
    const pkg = read(`packages/${dir}/package.json`);
    assert.match(dir, /^[a-z0-9][a-z0-9-]*$/);
    assert.equal(pkg.name, `@signalsafe/${dir}`);
    assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-[a-z\d-]+(?:\.[a-z\d-]+)*)?$/i);
    packages.set(pkg.name, { dir, pkg });
}
assert(packages.size, 'No package manifests');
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
    const all = names.map((name) => packages.get(name).dir);
    if (!base || /^0{40}$/.test(base)) return all;
    assert.match(base, /^[a-f\d]{40}$/i, 'Expected a full base commit SHA');
    // --no-renames keeps both sides of a move. NUL delimiters preserve unusual filenames.
    const files = [
        ...gitFiles('diff', '--name-only', '--no-renames', '-z', base, '--'),
        ...gitFiles('ls-files', '-z', '--others', '--exclude-standard'),
    ];
    const affected = new Set();
    for (const path of files) {
        const [root, dir] = path.split('/');
        if (root !== 'packages' || !all.includes(dir)) return all;
        affected.add(dir);
    }
    // Examples and showcases consume siblings independently of the library's public contract.
    const consumers = new Map(names.map((name) => [packages.get(name).dir, new Set()]));
    function connect(dir, pkg) {
        for (const edge of internal(pkg, testInputs)) {
            consumers.get(packages.get(edge.name).dir).add(dir);
        }
    }
    for (const { dir, pkg } of packages.values()) connect(dir, pkg);
    for (const path of gitFiles(
        'ls-files',
        '-z',
        '--cached',
        '--others',
        '--exclude-standard',
        '--',
        'packages/*/*/package.json',
    )) {
        if (existsSync(path)) connect(path.split('/')[1], read(path));
    }
    // Set iteration visits each newly discovered consumer once, even across test-only cycles.
    for (const dir of affected) {
        for (const consumer of consumers.get(dir)) affected.add(consumer);
    }
    return [...affected].sort(compareNames);
}

function release(selected) {
    const ordered = new Map();
    const visiting = new Set();
    function visit(name) {
        if (ordered.has(name)) return;
        assert(!visiting.has(name), `Release dependency cycle at ${name}`);
        visiting.add(name);
        const { dir, pkg } = packages.get(name);
        const requires = internal(pkg, runtime);
        for (const edge of requires) visit(edge.name);
        visiting.delete(name);
        const file = `packages/${dir}/release-artifact.json`;
        const seal = existsSync(file) ? read(file) : null;
        ordered.set(name, {
            name,
            version: pkg.version,
            tag: `${dir}/v${pkg.version}`,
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
