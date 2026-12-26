// CVE-2026-138148: glob exclusions can miss line terminators. Walk generated
// and ignored files directly, without globs or following links outside the tree.
import assert from 'node:assert/strict';
import { readdirSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Temporary npm consumers without a workspace install pin the upstream
// merge of micromatch/picomatch#202 and verify the entire lock before npm ci.
export const matcherPin = Object.freeze({
    version: '4.0.7',
    resolved: 'https://codeload.github.com/micromatch/picomatch/tar.gz/838c9d791cbd0e7c92e858f71ae38f6597416c09',
    integrity: 'sha512-IqN9bdUhZTcAt+RIDjKct2gQN24LtY/RO0xvJfYEppTJeA0Cp9w2V1PEyZfYqxJJ503SN6AcfUZe7foPL4C+LQ==',
});
export const matcherOverride = Object.freeze({ ['picomatch@' + matcherPin.version]: matcherPin.resolved });

export function checkNpmMatcher(packages, expected = matcherPin) {
    const copies = Object.keys(packages).filter(
        path => path.endsWith('node_modules/picomatch') || packages[path].name === 'picomatch',
    );
    assert.deepEqual(copies, ['node_modules/picomatch']);
    const { version, resolved, integrity } = packages[copies[0]];
    assert.deepEqual({ version, resolved, integrity }, expected, 'Unreviewed picomatch archive');
}

function checkName(value) {
    if (/[\r\n\u2028\u2029]/u.test(value)) throw new Error('Line terminator in build path');
}

export function checkBuildPaths(root) {
    const pending = [root];
    while (pending.length) {
        const current = pending.pop();
        for (const entry of readdirSync(current, { withFileTypes: true })) {
            checkName(entry.name);
            if (current === root && entry.name === '.git') continue;
            if (entry.isDirectory()) pending.push(join(current, entry.name));
            if (entry.isSymbolicLink()) checkName(readlinkSync(join(current, entry.name)));
        }
    }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) checkBuildPaths(process.argv[2] ?? join(import.meta.dirname, '..'));
