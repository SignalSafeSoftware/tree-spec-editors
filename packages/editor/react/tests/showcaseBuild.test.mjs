import { browserAssets } from '../showcase/browserAssets.ts';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ files: new Map(), missing: new Set() }));
vi.mock('node:fs', () => ({
    readFileSync: (file) => {
        if (!state.files.has(String(file))) throw new Error(`Unexpected fixture: ${file}`);
        return state.files.get(String(file));
    },
    existsSync: (file) => !state.missing.has(String(file)),
}));
const root = resolve(import.meta.dirname, '../showcase');
const run = () => import('../showcase/check-build.mjs');
beforeEach(() => {
    vi.resetModules();
    state.files.clear();
    state.missing.clear();
    state.files.set(resolve(root, '../package.json'), JSON.stringify({ dependencies: {} }));
    state.files.set(resolve(root, 'package.json'), JSON.stringify({ private: true }));
    state.files.set(resolve(root, 'dist/index.html'), '<script src="./assets/app.js"></script><link href="./assets/app.css">');
    state.files.set(resolve(root, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/ace-builds': {} } }));
    state.missing.add(resolve(root, 'dist/jsoneditor'));
    for (const [file, source] of Object.entries(browserAssets)) {
        state.files.set(resolve(root, 'dist', file), Buffer.from(file));
        state.files.set(resolve(root, 'node_modules', source), Buffer.from(file));
    }
});
describe('gallery build and audited vendor guard', () => {
    it('accepts relative assets and exact audited vendor bytes', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        try {
            await run();
            expect(log).toHaveBeenCalledOnce();
            expect(log).toHaveBeenCalledWith('TreeSpec editor Page assets verified');
        } finally {
            log.mockRestore();
        }
    });
    it.each([
        'node_modules/jsoneditor',
        'node_modules/ajv/node_modules/uri-js',
        'node_modules/@puckeditor/core',
        'node_modules/@puckeditor/core/node_modules/flat',
    ])(
        'rejects a lock containing %s', async (path) => {
            state.files.set(resolve(root, 'package-lock.json'), JSON.stringify({ packages: { [path]: {} } }));
            await expect(run()).rejects.toThrow('Unexpected showcase dependency');
        },
    );
    it.each(['public', 'host-dependency', 'absolute', 'remote', 'missing', 'vendor', 'missing-vendor', 'jsoneditor'])(
        'rejects %s build inputs', async (failure) => {
            if (failure === 'public') state.files.set(resolve(root, 'package.json'), JSON.stringify({ private: false }));
            if (failure === 'host-dependency') state.files.set(resolve(root, '../package.json'), JSON.stringify({ devDependencies: { '@signalsafe/learning-react': '1.0.0' } }));
            if (failure === 'absolute') state.files.set(resolve(root, 'dist/index.html'), '<script src="/assets/app.js"></script>');
            if (failure === 'remote') state.files.set(resolve(root, 'dist/index.html'), '<script src="https://example.test/app.js"></script>');
            if (failure === 'missing') state.missing.add(resolve(root, 'dist/assets/app.js'));
            if (failure === 'vendor') state.files.set(resolve(root, 'dist/ace/ace.js'), Buffer.from('modified'));
            if (failure === 'missing-vendor') state.files.delete(resolve(root, 'dist/ace/worker-json.js'));
            if (failure === 'jsoneditor') state.missing.delete(resolve(root, 'dist/jsoneditor'));
            await expect(run()).rejects.toThrow();
        },
    );
});
