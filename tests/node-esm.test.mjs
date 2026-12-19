import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fixNodeEsmRelativeImports } from '../scripts/node-esm.mjs';

test('only optional smoke builds allow missing output and no build follows symlinks', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'esm-output-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const dist = path.join(root, 'dist');
    assert.throws(() => fixNodeEsmRelativeImports(dist), /real dist/);
    fixNodeEsmRelativeImports(dist, { allowMissing: true });
    fs.symlinkSync(root, dist, 'dir');
    assert.throws(() => fixNodeEsmRelativeImports(dist, { allowMissing: true }), /real dist/);
});

test('rewrites only resolvable relative ESM imports in generated JS and declarations', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'esm-imports-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const dist = path.join(root, 'dist');
    fs.mkdirSync(path.join(dist, 'folder'), { recursive: true });
    fs.writeFileSync(path.join(root, 'other.js'), "import './value';");
    fs.symlinkSync(path.join(root, 'other.js'), path.join(dist, 'link.js'));
    fs.symlinkSync(root, path.join(dist, 'link'), 'dir');
    fs.writeFileSync(path.join(dist, 'folder/index.js'), 'export {};');
    fs.writeFileSync(path.join(dist, 'value.js'), 'export {};');
    fs.writeFileSync(path.join(dist, 'folder/nested.d.ts'), 'export * from "../value";');
    fs.writeFileSync(path.join(dist, 'ignored.txt'), "import './value';");
    fs.writeFileSync(path.join(dist, 'types.d.ts'), "export * from './value';");
    const input =
        "export * from './folder';\nimport './value';\nimport './value.js';\nimport './absent';\nexport * from 'external';";
    fs.writeFileSync(path.join(dist, 'index.js'), input);
    fixNodeEsmRelativeImports(dist);
    fixNodeEsmRelativeImports(dist);
    assert.equal(
        fs.readFileSync(path.join(dist, 'folder/nested.d.ts'), 'utf8'),
        'export * from "../value.js";',
    );
    assert.equal(fs.readFileSync(path.join(root, 'other.js'), 'utf8'), "import './value';");
    assert.equal(fs.readFileSync(path.join(dist, 'ignored.txt'), 'utf8'), "import './value';");
    assert.equal(
        fs.readFileSync(path.join(dist, 'index.js'), 'utf8'),
        input.replace("'./folder'", "'./folder/index.js'").replace("'./value'", "'./value.js'"),
    );
    assert.equal(
        fs.readFileSync(path.join(dist, 'types.d.ts'), 'utf8'),
        "export * from './value.js';",
    );
});
