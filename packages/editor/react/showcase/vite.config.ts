import { contractData } from './contractData.ts';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserAssets } from './browserAssets.ts';

const modules = resolve(import.meta.dirname, 'node_modules');
const publicDir = resolve(modules, '.cache/showcase-assets');
for (const [asset, source] of Object.entries(browserAssets)) {
    const target = resolve(publicDir, asset);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(resolve(modules, source), target);
}

export default defineConfig({
    root: fileURLToPath(new URL('.', import.meta.url)),
    base: './',
    publicDir,
    plugins: [react(), contractData()],
    resolve: { alias: [{ find: /^react-compiler-runtime$/, replacement: 'react/compiler-runtime' }], dedupe: ['react', 'react-dom'] },
    build: {
        rolldownOptions: {
            output: {
                strictExecutionOrder: true,
                codeSplitting: {
                    includeDependenciesRecursively: false,
                    groups: [
                        { name: 'react', test: /node_modules\/(?:react|react-dom|scheduler)\// },
                        { name: 'vendor', test: /node_modules\//, maxSize: 550_000 },
                    ],
                },
            },
        },
        outDir: 'dist',
        emptyOutDir: true,
    },
});
