import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkBuildPaths } from '../scripts/check-paths.mjs';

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
