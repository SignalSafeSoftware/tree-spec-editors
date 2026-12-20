import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserAssets } from './browserAssets.ts';
const showcaseRoot = dirname(fileURLToPath(import.meta.url));
const library = JSON.parse(readFileSync(resolve(showcaseRoot, '../package.json'), 'utf8'));
const showcase = JSON.parse(readFileSync(resolve(showcaseRoot, 'package.json'), 'utf8'));
assert.equal(showcase.private, true, 'The gallery is a private consumer project');
assert.ok(
    !library.dependencies?.['@signalsafe/learning-react'] &&
        !library.devDependencies?.['@signalsafe/learning-react'],
    'Keep the Node 24 demonstration host outside the reusable library dependency graph',
);
const lock = JSON.parse(readFileSync(resolve(showcaseRoot, 'package-lock.json'), 'utf8'));
for (const path of Object.keys(lock.packages)) {
    assert.doesNotMatch(path, /node_modules\/(?:jsoneditor|uri-js|@puckeditor\/core|flat)$/, 'Unexpected showcase dependency');
}
const root = resolve(showcaseRoot, 'dist');
for (const [asset, source] of Object.entries(browserAssets)) {
    assert.deepEqual(
        readFileSync(resolve(root, asset)),
        readFileSync(resolve(showcaseRoot, 'node_modules', source)),
        `Browser asset differs from audited dependency: ${asset}`,
    );
}
assert.ok(!existsSync(resolve(root, 'jsoneditor')), 'Source must ship only Ace');
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const reference = match[1];
    assert.ok(
        reference && !reference.startsWith('/') && !reference.startsWith('http'),
        'Use project-relative Page assets',
    );
    assert.ok(existsSync(resolve(root, reference)), `Missing Page asset: ${reference}`);
}
console.log('TreeSpec editor Page assets verified');
