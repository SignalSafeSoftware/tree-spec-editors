import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import { auditDependencies, checkFixtureMatcher, createAuditLock } from '../scripts/audit-dependencies.mjs';

const entry = (name, version, range = version) =>
    `"${name}@${range}":\n  version: "${version}"\n  resolution: "${name}@npm:${version}"\n  checksum: 10c0/${'a'.repeat(128)}\n`;
const header = '__metadata:\n  version: 10\n';

test('every distinct locked version, including non-host platform packages, is audited', () => {
    const source =
        header +
        [
            entry('picomatch', '4.0.7', '^4.0.4'),
            entry('picomatch', '4.0.7', '^4.0.7'),
            entry('picomatch', '3.0.1'),
            entry('@typescript/typescript-win32-x64', '7.0.2').replace(
                /checksum: .+/,
                'conditions: os=win32 & cpu=x64',
            ),
            entry('@typescript/typescript-linux-x64', '7.0.2'),
        ].join('\n');
    const { manifest, lock } = createAuditLock(source);
    assert.deepEqual(Object.values(manifest.dependencies), [
        'npm:picomatch@4.0.7',
        'npm:picomatch@3.0.1',
        'npm:@typescript/typescript-win32-x64@7.0.2',
        'npm:@typescript/typescript-linux-x64@7.0.2',
    ]);
    assert.equal(lock.lockfileVersion, 3);
    assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies);
    assert.equal(Object.keys(lock.packages).length, 5);
    assert.equal(lock.packages['node_modules/locked-1'].name, 'picomatch');
});

test('unparseable, empty, untrusted and mismatched package identities fail closed', () => {
    const valid = header + entry('picomatch', '4.0.7');
    for (const source of [
        '',
        'broken: [invalid',
        valid + entry('@signalsafe/tree-spec-editor-core', '1.0.0'),
        valid.replace('@npm:4.0.7', '@workspace:packages/unregistered'),
        valid.replace('@npm:', '@file:'),
        valid.replace('@npm:', '@https://untrusted.invalid/'),
        valid.replace('@npm:4.0.7', '@npm:4.0.8'),
        valid.replace('10c0/', 'broken'),
        valid.replace('version: "4.0.7"', 'version "invalid"'),
    ]) {
        assert.throws(() => createAuditLock(source));
    }
});

test('keep the reviewed globstar backport in the audit under its published version', () => {
    const lock = readFileSync(new URL('../yarn.lock', import.meta.url), 'utf8');
    const patch = lock.split('\n\n').find(block => block.startsWith('"picomatch@patch:'));
    const { resolutions } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const entries = parse(lock);
    // Keep the registry entry as the patch input, never as a consumer resolution.
    const target = parse(patch);
    const descriptor = Object.keys(target)[0];
    assert.deepEqual(Object.keys(entries).filter(key => key.startsWith('picomatch@')).sort(),
        ['picomatch@npm:4.0.7', descriptor]);
    for (const { dependencies } of Object.values(entries)) {
        if (dependencies?.picomatch) {
            assert.equal('picomatch@' + resolutions['picomatch@' + dependencies.picomatch], descriptor);
        }
    }
    const source = header + patch;
    assert.deepEqual(Object.values(createAuditLock(source).manifest.dependencies), ['npm:picomatch@4.0.7']);
    assert.throws(() => createAuditLock(source.replace('hash=45036e', 'hash=000000')));
    assert.throws(() => createAuditLock(source.replace('10c0/', 'broken/')));
    assert.throws(() => createAuditLock(source.replace('version: 4.0.7', 'version: 4.0.8')));
});

test('isolated npm installs pin the same reviewed backport as Yarn', () => {
    assert.doesNotThrow(() => checkFixtureMatcher('packages/editor/react/showcase'));
});

test('npm aliases preserve the actual advisory package identity', () => {
    const source =
        header +
        entry('picomatch', '4.0.7').replace('picomatch@4.0.7', 'discovery@npm:picomatch@4.0.7');
    assert.deepEqual(Object.values(createAuditLock(source).manifest.dependencies), [
        'npm:picomatch@4.0.7',
    ]);
});

test('all-severity audit preserves scanner failures and includes every scope', () => {
    const directory = mkdtempSync(join(tmpdir(), 'workspace-audit-'));
    try {
        const cli = join(directory, 'npm-cli.js');
        writeFileSync(
            cli,
            `const assert = require('node:assert/strict');\n` +
                `assert.deepEqual(process.argv.slice(2), ['audit','--package-lock-only','--audit-level=info','--include=dev','--include=optional','--include=peer','--json']);\n` +
                `const lock = require(process.cwd() + '/package-lock.json');\n` +
                `assert.ok(Object.values(lock.packages).some(p => p.name === '@typescript/typescript-win32-x64'));\n` +
                `process.exit(7);\n`,
        );
        const script = fileURLToPath(new URL('../scripts/audit-dependencies.mjs', import.meta.url));
        const result = childProcess.spawnSync(process.execPath, [script], {
            env: { ...process.env, npm_execpath: cli },
            encoding: 'utf8',
        });
        assert.equal(result.status, 7, result.stderr);
        writeFileSync(cli, 'process.exit(0);\n');
        assert.equal(auditDependencies(cli), 0);
        assert.throws(() => auditDependencies(join(directory, 'not-npm.js')));
        for (const status of [1, 2]) {
            writeFileSync(cli, `process.exit(${status});\n`);
            assert.equal(auditDependencies(cli), status);
        }
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test('fails closed when the scanner cannot run or terminates without a status', (t) => {
    const run = t.mock.method(childProcess, 'spawnSync', () => ({ error: new Error('registry unavailable') }));
    const audit = () => auditDependencies('/tool/npm-cli.js');
    assert.throws(audit, /registry unavailable/);
    run.mock.mockImplementation(() => ({ status: null, signal: 'SIGTERM' }));
    assert.throws(audit, /must complete/);
    run.mock.mockImplementation(() => ({ status: null, signal: null }));
    assert.throws(audit, assert.AssertionError);
});
