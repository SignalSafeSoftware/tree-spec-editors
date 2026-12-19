import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    fixNodeEsmRelativeImports,
    runSmokePackage,
} from '../scripts/smoke-package-lib.mjs';

const roots = [];
function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'tree-editor-tooling-'));
    roots.push(root);
    return root;
}
afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('owning package production tools', () => {
    it('normalizes only real relative ESM file and directory owners', () => {
        const root = fixture();
        fixNodeEsmRelativeImports(join(root, 'missing'));
        mkdirSync(join(root, 'nested'));
        for (const file of ['owner.js', 'already.mjs', 'nested/index.js'])
            writeFileSync(join(root, file), 'export const value = 1;');
        writeFileSync(join(root, 'ignored.txt'), 'not JavaScript');
        const input =
            "import './owner';\nexport { value } from './nested';\nimport 'external';\nimport './already.mjs';\nimport './missing';";
        writeFileSync(join(root, 'index.js'), input);
        writeFileSync(join(root, 'types.d.ts'), "export * from './owner';");
        fixNodeEsmRelativeImports(root);
        expect(readFileSync(join(root, 'index.js'), 'utf8')).toBe(
            input.replace("'./owner'", "'./owner.js'").replace("'./nested'", "'./nested/index.js'"),
        );
        expect(readFileSync(join(root, 'types.d.ts'), 'utf8')).toContain("'./owner.js'");
        fixNodeEsmRelativeImports(root);
    });

    it('builds, packs, installs and checks a disposable package through the real tools', () => {
        const root = fixture();
        mkdirSync(join(root, 'scripts'));
        writeFileSync(
            join(root, 'package.json'),
            JSON.stringify({
                name: 'tree-editor-smoke-fixture',
                version: '1.0.0',
                type: 'module',
                main: './dist/index.js',
                types: './dist/index.d.ts',
                files: ['dist', 'README.md', 'LICENSE'],
                scripts: { build: 'node scripts/build.mjs' },
                devDependencies: { typescript: '7.0.2' },
            }),
        );
        writeFileSync(join(root, 'README.md'), 'Fixture package');
        writeFileSync(join(root, 'LICENSE'), 'MIT');
        writeFileSync(
            join(root, 'scripts/build.mjs'),
            "import { mkdirSync, writeFileSync } from 'node:fs'; mkdirSync('dist', {recursive:true}); writeFileSync('dist/index.js', 'export const fixture = true;'); writeFileSync('dist/index.d.ts', 'export declare const fixture: boolean;');",
        );
        runSmokePackage({ runtimeChecks: [{ exports: ['fixture'] }] }, root);
        runSmokePackage({ typecheckSubpaths: ['.'] }, root);
        // The installed dependency graph must be checked too. This declaration
        // reproduces a removed global JSX dependency in an unexported shipped file.
        writeFileSync(
            join(root, 'scripts/build.mjs'),
            "import { mkdirSync, writeFileSync } from 'node:fs'; mkdirSync('dist', {recursive:true}); writeFileSync('dist/index.js', 'export const fixture = true;'); writeFileSync('dist/index.d.ts', 'export declare const fixture: boolean;'); writeFileSync('dist/private.d.ts', 'export declare const internal: JSX.Element;');",
        );
        // Capture only the deliberately broken fixture. Real consumers still report errors to CI.
        function expectSmokeFailure(config, diagnostic) {
            const moduleUrl = new URL('../scripts/smoke-package-lib.mjs', import.meta.url);
            const script = `import { runSmokePackage } from ${JSON.stringify(moduleUrl.href)};
                runSmokePackage(${JSON.stringify(config)}, process.cwd());`;
            const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
                cwd: root,
                encoding: 'utf8',
            });
            expect(result.error).toBeUndefined();
            expect(result.status).toBe(1);
            expect(result.stdout + result.stderr).toContain(diagnostic);
        }
        expectSmokeFailure({ typecheckSubpaths: ['.'] }, "error TS2503: Cannot find namespace 'JSX'.");
        // Missing exports must fail the actual installed consumer, not a source alias.
        expectSmokeFailure(
            { runtimeChecks: [{ subpath: '.', exports: ['absent'] }] },
            'missing export absent from tree-editor-smoke-fixture',
        );
        // An unbuildable package must stop before it can be approved for publication.
        writeFileSync(join(root, 'scripts/build.mjs'), "throw new Error('broken build fixture');");
        expectSmokeFailure({}, 'Error: broken build fixture');
    }, 120000);

    it('checks the real owning public root and strict installed declarations', async () => {
        const output = vi.spyOn(console, 'log');
        const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
        try {
            await import('../scripts/smoke-package.mjs');
            expect(output).toHaveBeenCalledWith(
                expect.stringMatching(/^tarball contents audit OK \(\d+ paths\)$/),
            );
            expect(output).toHaveBeenCalledWith('type declaration checks OK');
            expect(output).toHaveBeenCalledWith(`smoke-package: OK (${pkg.name}@${pkg.version})`);
        } finally {
            output.mockRestore();
        }
    }, 240000);
});
