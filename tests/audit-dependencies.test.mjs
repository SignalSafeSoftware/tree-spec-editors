import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { checkInstalledMatcher } from '../scripts/check-paths.mjs';
import { auditDependencies, checkFixtureMatcher, createAuditLock } from '../scripts/audit-dependencies.mjs';

const entry = (name, version, range = version) =>
    `"${name}@${range}":\n  version: "${version}"\n  resolution: "${name}@npm:${version}"\n  checksum: 10c0/${'a'.repeat(128)}\n`;
const require = createRequire(import.meta.url);
const blocks = readFileSync(new URL('../yarn.lock', import.meta.url), 'utf8').split('\n\n');
const registry = blocks.find(block => block.startsWith('"picomatch@npm:'));
const patch = blocks.find(block => block.startsWith('"picomatch@patch:'));
const header = ['__metadata:\n  version: 10', registry, patch, ''].join('\n');

test('every distinct locked version, including non-host platform packages, is audited', () => {
    const source =
        header +
        [
            entry('minimatch', '4.0.7', '^4.0.4'),
            entry('minimatch', '4.0.7', '^4.0.7'),
            entry('minimatch', '3.0.1'),
            entry('@typescript/typescript-win32-x64', '7.0.2').replace(
                /checksum: .+/,
                'conditions: os=win32 & cpu=x64',
            ),
            entry('@typescript/typescript-linux-x64', '7.0.2'),
        ].join('\n');
    const { manifest, lock } = createAuditLock(source);
    assert.deepEqual(Object.values(manifest.dependencies), [
        'npm:picomatch@4.0.7',
        'npm:minimatch@4.0.7',
        'npm:minimatch@3.0.1',
        'npm:@typescript/typescript-win32-x64@7.0.2',
        'npm:@typescript/typescript-linux-x64@7.0.2',
    ]);
    assert.equal(lock.lockfileVersion, 3);
    assert.deepEqual(lock.packages[''].dependencies, manifest.dependencies);
    assert.equal(Object.keys(lock.packages).length, 6);
    assert.equal(lock.packages['node_modules/locked-2'].name, 'minimatch');
});

test('unparseable, empty, untrusted and mismatched package identities fail closed', () => {
    assert.throws(() => createAuditLock(''));
    const valid = entry('minimatch', '4.0.7');
    for (const source of [
        'broken: [invalid',
        valid + entry('@signalsafe/tree-spec-editor-core', '1.0.0'),
        valid.replace('@npm:4.0.7', '@workspace:packages/unregistered'),
        valid.replace('@npm:', '@file:'),
        valid.replace('@npm:', '@https://untrusted.invalid/'),
        valid.replace('@npm:4.0.7', '@npm:4.0.8'),
        valid.replace('10c0/', 'broken'),
        valid.replace('version: "4.0.7"', 'version "invalid"'),
    ]) {
        assert.throws(() => createAuditLock(header + source));
    }
});

test('the patch and its source are mandatory and cannot be redirected or bypassed', () => {
    const { resolutions } = require('../package.json');
    const inventory = createAuditLock(header);
    assert.deepEqual(Object.values(inventory.manifest.dependencies), ['npm:picomatch@4.0.7']);
    for (const source of [
        header.replace(patch, ''),
        header.replace(registry, ''),
        header.replace('hash=45036e', 'hash=000000'),
        header.replace('10c0/', 'broken/'),
        header.replace(patch, patch.replace('10c0/', 'broken/')),
        header.replace(patch, patch.replace('version: 4.0.7', 'version: 4.0.8')),
        header.replace(patch, patch.replace('picomatch@patch:', 'other@patch:')),
        header.replace(patch, patch.replace(/resolution: .+/, 'resolution: "picomatch@npm:4.0.7"')),
        header + entry('picomatch', '3.0.1'),
        header + entry('picomatch', '4.0.7').replace('picomatch@4.0.7', 'alias@npm:4.0.7'),
        header + entry('tool', '1.0.0') + '  dependencies:\n    alias: "npm:picomatch@4.0.7"',
        header + entry('tool', '1.0.0') + '  dependencies:\n    picomatch: "npm:4.0.7"',
    ]) assert.throws(() => createAuditLock(source));
    assert.throws(() => createAuditLock(header, {}));
    assert.throws(() => createAuditLock(header, { ...resolutions, 'tool/picomatch': '4.0.7' }));
    assert.throws(() => createAuditLock(header, { ...resolutions, alias: 'npm:picomatch@4.0.7' }));
});

test('every installed Yarn matcher handles line terminators without widening exclusions', () => {
    for (const dir of ['.']) {
        const path = join(import.meta.dirname, '..', dir, 'node_modules/picomatch');
        checkInstalledMatcher(path);
        for (const tool of ['tinyglobby', 'fdir', 'vite', 'vitest']) {
            const fromTool = createRequire(require.resolve(join(path, '..', tool, 'package.json')));
            assert.equal(fromTool.resolve('picomatch'), join(path, 'index.js'));
        }
        for (const match of [require(path), require(join(path, 'posix.js'))]) {
            for (const fastpaths of [true, false]) {
                const matches = match('**/*.js', { fastpaths });
                for (const separator of ['\r', '\n', '\u2028', '\u2029']) {
                    assert.ok(matches('a' + separator + 'b/file.js'));
                }
                assert.ok(matches('src/file.js'));
                assert.ok(!matches('src/.private/file.js'));
                assert.ok(!matches('src/file.ts'));
            }
        }
    }
});

test('isolated npm installs pin the same reviewed backport as Yarn', () => {
    assert.doesNotThrow(() => checkFixtureMatcher('packages/editor/react/showcase'));
});

test('npm aliases preserve the actual advisory package identity', () => {
    const source =
        header +
        entry('minimatch', '4.0.7').replace('minimatch@4.0.7', 'discovery@npm:minimatch@4.0.7');
    assert.deepEqual(Object.values(createAuditLock(source).manifest.dependencies), [
        'npm:picomatch@4.0.7',
        'npm:minimatch@4.0.7',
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
