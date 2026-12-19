import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { systemTarCommand, verifyTarballContents } from '../scripts/package-archive.mjs';

test('archive checks use the system tool on each platform', () => {
    assert.equal(systemTarCommand('win32'), String.raw`C:\Windows\System32\tar.exe`);
    assert.equal(systemTarCommand('linux'), '/usr/bin/tar');
});

test('published archives contain the declared entry points and no private files', (t) => {
    function verify(paths, manifest) {
        const root = mkdtempSync(join(tmpdir(), 'editor-archive-'));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        for (const name of paths) {
            const file = join(root, 'package', name);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, '');
        }
        const output = join(root, 'fixture.tgz');
        execFileSync(systemTarCommand(), ['-czf', output, '-C', root, 'package']);
        verifyTarballContents(output, manifest);
    }

    const base = ['package.json', 'README.md', 'LICENSE'];
    const manifest = {
        main: './dist/index.js',
        types: './dist/index.d.ts',
        exports: {
            '.': { import: './dist/index.js', types: './dist/index.d.ts' },
            './extra': { import: './dist/extra.js' },
            './string': './dist/index.js',
            './null': null,
        },
    };
    const files = [...base, 'dist/index.js', 'dist/index.d.ts', 'dist/extra.js'];
    verify(base, {});
    verify(files, manifest);
    for (const entry of files) {
        assert.throws(() => verify(files.filter((name) => name !== entry), manifest), /missing required path/);
    }
    for (const name of [
        'tests/leaked.ts', 'coverage/lcov.info', 'node_modules/leaked.js', '.env', 'src/leaked.ts',
        'scripts/leaked.mjs', '.github/leaked.yml', 'README.standalone.md', 'prompts/leaked.md', 'log/PROMPT_LOG.txt',
    ]) {
        assert.throws(() => verify([...files, name], manifest), /unwanted path/);
    }
});
