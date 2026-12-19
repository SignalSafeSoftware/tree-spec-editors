import { parseSync, Visitor } from 'vite';
import { describe, it } from 'vitest';
import pkg from '../package.json';
import { assertNoBootstrap, assertPackageImports } from '../../../../tests/package-dependencies';

describe('package dependency declarations', () => {
    it('does not declare forbidden Bootstrap runtime dependencies', () => {
        assertNoBootstrap(pkg);
    });

    it('keeps source and dist imports within the declared package boundary', () => {
        assertPackageImports(pkg, new URL('../', import.meta.url), { parseSync, Visitor });
    });
});
