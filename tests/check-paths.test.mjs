import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { checkBuildPaths, checkInstalledMatcher, checkNpmMatcher, matcherOverride, matcherPin } from '../scripts/check-paths.mjs';

test('scan ignored build outputs and links independently of glob filters', t => {
    const root = mkdtempSync(join(tmpdir(), 'build-paths-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dist = join(root, 'packages', 'example', 'dist');
    mkdirSync(dist, { recursive: true });
    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, '.gitignore'), 'dist/\n');
    writeFileSync(join(dist, 'résumé 1.js'), '');
    symlinkSync(root, join(dist, 'loop'));
    checkBuildPaths(root);
    const command = join(import.meta.dirname, '..', 'scripts', 'check-paths.mjs');
    execFileSync(process.execPath, [command, root]);
    execFileSync(process.execPath, [command]);
    for (const separator of ['\r', '\n', '\u2028', '\u2029']) {
        const path = join(dist, 'generated' + separator + '.js');
        writeFileSync(path, '');
        assert.throws(() => checkBuildPaths(root), /Line terminator/);
        rmSync(path);
    }
    mkdirSync(join(dist, 'nested\noutput'));
    assert.throws(() => execFileSync(process.execPath, [command, root], { stdio: 'pipe' }), /Line terminator/);
    rmSync(join(dist, 'nested\noutput'), { recursive: true });
    symlinkSync('bad\nname', join(dist, 'alias'));
    assert.throws(() => checkBuildPaths(root), /Line terminator/);
});

test('isolated npm installs require exactly one reviewed matcher', () => {
    assert.deepEqual(matcherOverride, { 'picomatch@4.0.7': matcherPin.resolved });
    const path = 'node_modules/picomatch';
    const locked = { [path]: matcherPin };
    checkNpmMatcher(locked);
    assert.throws(() => checkNpmMatcher({}));
    assert.throws(() => checkNpmMatcher({ [path]: { ...matcherPin, name: 'other' } }));
    assert.throws(() => checkNpmMatcher({ [path]: { ...matcherPin, link: true } }));
    assert.throws(() => checkNpmMatcher({ ...locked, 'node_modules/alias': { name: 'picomatch' } }));
    assert.throws(() => checkNpmMatcher({ ...locked, ['node_modules/other/' + path]: matcherPin }));
    for (const key of Object.keys(matcherPin)) {
        assert.throws(() => checkNpmMatcher({ [path]: { ...matcherPin, [key]: 'changed' } }), /Unreviewed/);
    }
});

test('reject missing, redirected or changed matcher files even in a nested installation', t => {
    const root = mkdtempSync(join(tmpdir(), 'matcher-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = join(root, 'node_modules/tool/node_modules/picomatch');
    assert.throws(() => checkInstalledMatcher(dir));
    const [workspace] = createRequire(import.meta.url)('../package.json').workspaces;
    const fromWorkspace = createRequire(join(import.meta.dirname, '..', workspace, 'package.json'));
    cpSync(dirname(fromWorkspace.resolve('picomatch/package.json')), dir, { recursive: true });
    checkBuildPaths(root);
    const parser = join(dir, 'lib/parse.js');
    writeFileSync(parser, 'changed');
    assert.throws(() => checkInstalledMatcher(dir), /Unreviewed/);
    assert.throws(() => checkBuildPaths(root), /Unreviewed/);
    rmSync(parser);
    symlinkSync('scan.js', parser);
    assert.throws(() => checkBuildPaths(root), /Redirected/);
});
