import { describe, expect, it } from 'vitest';
import { getImageDependencyInputs } from '../docs/demo/image-dependencies.mjs';

const renderer = { name: 'canvas', dependencies: { core: '^1' }, peerDependencies: { react: '^19' } };
const core = { name: 'core', dependencies: { shared: '^2', provider: '1' } };
const root = 'canvas@workspace:packages/tree-spec-editor-react';
const shared = 'shared@npm:^2, shared@npm:2.0.0';

function imageLockfile() {
    return {
        [root]: {
            resolution: root,
            dependencies: { core: 'npm:^1', react: 'npm:19', vite: 'npm:8' },
        },
        'core@npm:^1, core@workspace:packages/core': {
            resolution: 'core@workspace:packages/core',
            dependencies: { shared: 'npm:^2', provider: 'npm:1', vite: 'npm:8' },
        },
        [shared]: {
            resolution: 'shared@npm:2.0.0',
            checksum: 'shared-2',
            dependencies: { absent: 'npm:1' },
            dependenciesMeta: { absent: { optional: true } },
            peerDependencies: { react: '^19', provider: '1', optionalPeer: '^1' },
            peerDependenciesMeta: { optionalPeer: { optional: true } },
        },
        'provider@npm:1': { resolution: 'provider@npm:1.0.0' },
        'shared@npm:1': { resolution: 'shared@npm:1.0.0' },
        'react@npm:19': {
            resolution: 'react@npm:19.3.1',
            checksum: 'react-19',
            peerDependencies: { core: '^1' },
        },
        'vite@npm:8': { resolution: 'vite@npm:8.4.4' },
    };
}

describe('documentation image dependency fingerprint', () => {
    it('selects the locked range through a sibling and deduplicates cyclic peers', () => {
        expect(getImageDependencyInputs(imageLockfile(), renderer, core)).toEqual([
            { resolution: 'core@workspace:packages/core' },
            { resolution: 'provider@npm:1.0.0' },
            { resolution: 'react@npm:19.3.1', checksum: 'react-19' },
            { resolution: 'shared@npm:2.0.0', checksum: 'shared-2' },
        ]);
    });

    it('keeps tooling updates from invalidating the image', () => {
        const lockfile = imageLockfile();
        const before = getImageDependencyInputs(lockfile, renderer, core);
        lockfile['vite@npm:8'].resolution = 'vite@npm:8.5.0';
        expect(getImageDependencyInputs(lockfile, renderer, core)).toEqual(before);
    });

    it('invalidates the image when transitive renderer content changes', () => {
        const lockfile = imageLockfile();
        const before = getImageDependencyInputs(lockfile, renderer, core);
        lockfile[shared].checksum = 'new-content';
        expect(getImageDependencyInputs(lockfile, renderer, core)).not.toEqual(before);
    });

    it('tracks a change of resolution even when the old version is still present', () => {
        const lockfile = imageLockfile();
        lockfile['core@npm:^1, core@workspace:packages/core'].dependencies.shared = 'npm:1';
        expect(getImageDependencyInputs(lockfile, renderer, core)).toContainEqual({ resolution: 'shared@npm:1.0.0' });
    });

    it('fails instead of accepting an incomplete lockfile', () => {
        expect(() => getImageDependencyInputs({}, renderer, core)).toThrow('Missing renderer workspace');
        const lockfile = imageLockfile();
        Reflect.deleteProperty(lockfile, 'react@npm:19');
        expect(() => getImageDependencyInputs(lockfile, renderer, core)).toThrow('Missing locked image dependency: react');
        const nestedMissing = imageLockfile();
        Reflect.deleteProperty(nestedMissing, shared);
        expect(() => getImageDependencyInputs(nestedMissing, renderer, core)).toThrow('shared from core@workspace:packages/core');
    });
});
