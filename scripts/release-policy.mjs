import assert from 'node:assert/strict';

export const successor = {name: 'SignalSafeSoftware/tree-spec-editors', id: 1513343446, selector: ''};
export const repo = '.';

export function archiveSeal(pkg, file) {
    assert.equal(pkg.filename, file);
    return pkg;
}

export function checkManifest(packed) {
    // These original npm-only hooks must never execute during rehearsal.
    for (const hook of ['prepare', 'prepublishOnly']) {
        assert([undefined, 'npm run build'].includes(packed.scripts[hook]), 'Unexpected npm hook');
    }
    assert.deepEqual(packed.publishConfig, {access: 'public'}, 'Unexpected publish configuration');
}

export function retainEvidence(directory) {
    assert.equal(directory, undefined, 'Unexpected evidence directory');
}
