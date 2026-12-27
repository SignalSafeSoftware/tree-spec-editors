import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, posix } from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';
import { checkInstalledMatcher, checkNpmMatcher } from './check-paths.mjs';
import { packages as libraries } from './workspaces.mjs';
const require = createRequire(import.meta.url);
const { parse } = require('yaml');
const semver = require('semver');
const workspaces = new Set([
    require('../package.json').name + '@workspace:.',
    ...Array.from(libraries.values(), ({ pkg, dir }) => `${pkg.name}@workspace:${dir}`),
]);

// CVE-2026-138148, micromatch/picomatch#202. The raw archive is only
// the patch input. Keep its identity in the audit, never as a direct install.
const registry = 'picomatch@npm:4.0.7';
const patch = '.yarn/patches/picomatch-npm-4.0.7-2906b103fe.patch';
const target = 'patch:picomatch@npm%3A4.0.7#~/' + patch;
const descriptor = 'picomatch@' + target;
const patchedLocator = descriptor + '::version=4.0.7&hash=45036e';

function checkMatcherLock(entries, resolutions) {
    const pins = Object.entries(resolutions).filter(([key, value]) => key.includes('picomatch') || value.includes('picomatch'));
    assert.deepEqual(Object.fromEntries(pins), { 'picomatch@npm:^4.0.4': target, 'picomatch@npm:^4.0.7': target });
    const selectors = Object.keys(entries).filter(key => key.includes('picomatch@') || entries[key].resolution?.startsWith('picomatch@'));
    assert.deepEqual(new Set(selectors), new Set([registry, descriptor]), 'Expected only the reviewed picomatch source and backport');
    assert.equal(entries[registry].resolution, registry);
    assert.equal(entries[registry].checksum, '10c0/beb6ae02c43ae44e84883b90830196d9046b1726ead292adcf7f57945e0bb0d992d68563d87e03b484b6f3c9a5c6defda7523477f047d7f0e663f126cc01787f');
    assert.equal(entries[descriptor].resolution, patchedLocator);
    assert.equal(entries[descriptor].checksum, '10c0/891faa6ed74bd5ec07d8bd267f3d9b389f76127111c55ee908ee04e50a129bb50a5e8f123f5fa515e228e0f74e7c7cb86752c99fddd961a6eb377585a9740cd5');
    const bytes = readFileSync(new URL('../' + patch, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), 'f10928d999fcb91a16f3151aaee3e1afad14278371c3db2e6a071a666368aa49');
    for (const { dependencies } of Object.values(entries)) {
        for (const [name, range] of Object.entries(dependencies ?? {})) {
            assert.ok(!range.includes('picomatch@'), 'Unexpected picomatch alias');
            if (name === 'picomatch') assert.equal(resolutions['picomatch@' + range], target, 'Unpatched picomatch range');
        }
    }
}

// Audit every unique locked registry version, including optional packages for other
// platforms. A physical installation omits those packages and is insufficient.
export function createAuditLock(source, resolutions = require('../package.json').resolutions) {
    const parsed = parse(source);
    assert.ok(parsed?.__metadata?.version >= 8, 'Expected a modern Yarn lockfile');
    checkMatcherLock(parsed, resolutions);
    const dependencies = {};
    const packages = {};
    const versions = new Set();
    for (const [selector, entry] of Object.entries(parsed)) {
        if (selector === '__metadata') continue;
        if (workspaces.has(entry.resolution)) continue;
        // Yarn's built-in compatibility patches also have a registry entry.
        const locator = entry.resolution === patchedLocator ? registry : entry.resolution;
        if (/^(?:typescript|fsevents)@patch:/.test(locator)) {
            const original = decodeURIComponent(locator.split('@patch:')[1].split('#')[0]);
            assert.ok(
                locator.includes('#optional!builtin<compat/') &&
                    Object.values(parsed).some((item) => item.resolution === original),
            );
            continue;
        }
        const [name, version] = locator.split('@npm:');
        assert.match(name, /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i);
        assert.ok(!libraries.has(name), `Expected local workspace for ${name}`);
        assert.equal(semver.valid(version), entry.version, 'Invalid registry version');
        assert.equal(locator, name + '@npm:' + entry.version);
        // Yarn omits archive checksums for conditional platform packages. Audit their identities too.
        if (!entry.conditions) assert.match(entry.checksum, /^[a-z0-9]+\/[a-f0-9]{128}$/);
        const packageName = name.slice(name.lastIndexOf('/') + 1);
        const identity = `${name}@${entry.version}`;
        if (versions.has(identity)) continue;
        versions.add(identity);
        const alias = `locked-${versions.size}`;
        dependencies[alias] = `npm:${identity}`;
        packages[`node_modules/${alias}`] = {
            name,
            version: entry.version,
            resolved: `https://registry.npmjs.org/${name}/-/${packageName}-${entry.version}.tgz`,
        };
    }
    assert.ok(versions.size > 0, 'An empty dependency inventory is not a successful audit');
    return {
        manifest: {
            name: 'complete-yarn-lock-audit',
            version: '0.0.0',
            private: true,
            dependencies,
        },
        lock: {
            name: 'complete-yarn-lock-audit',
            version: '0.0.0',
            lockfileVersion: 3,
            packages: {
                '': { name: 'complete-yarn-lock-audit', version: '0.0.0', dependencies },
                ...packages,
            },
        },
    };
}

// Use the same reviewed Yarn backport for the independent npm fixtures.
export function checkFixtureMatcher(folder) {
    const read = file => JSON.parse(readFileSync(join(import.meta.dirname, '..', folder, file), 'utf8'));
    const resolved = 'file:' + posix.relative(folder, 'artifacts/picomatch-4.0.7.tgz');
    assert.equal(read('package.json').devDependencies.picomatch, resolved);
    checkNpmMatcher(read('package-lock.json').packages, {
        version: '4.0.7',
        resolved,
        integrity: 'sha512-Nd3hX8WGJ9N6sX4mYYg2h1PF+w9cw0GGqtMYvuKo55wti9IUvOeOQW/xrC6EngHAkaYj1gQuvhnxVNriqQLPVw==',
    });
}

export function auditDependencies(npmCli = process.env.npm_execpath) {
    assert.ok(npmCli && basename(npmCli) === 'npm-cli.js', 'Run with npm run audit:dependencies');
    const inventory = createAuditLock(
        readFileSync(new URL('../yarn.lock', import.meta.url), 'utf8'),
    );
    checkInstalledMatcher('node_modules/picomatch');
    const directory = mkdtempSync(join(tmpdir(), 'complete-yarn-lock-audit-'));
    try {
        writeFileSync(join(directory, 'package.json'), JSON.stringify(inventory.manifest));
        writeFileSync(join(directory, 'package-lock.json'), JSON.stringify(inventory.lock));
        const result = childProcess.spawnSync(
            process.execPath,
            [
                npmCli,
                'audit',
                '--package-lock-only',
                '--audit-level=info',
                '--include=dev',
                '--include=optional',
                '--include=peer',
                '--json',
            ],
            { cwd: directory, stdio: 'inherit' },
        );
        if (result.error) throw result.error;
        assert.equal(result.signal, null, 'The advisory scan must complete');
        assert.equal(typeof result.status, 'number');
        return result.status;
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
}

if (import.meta.main) {
    process.exitCode = auditDependencies();
}
