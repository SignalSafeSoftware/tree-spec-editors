// CVE-2026-138148: glob exclusions can miss line terminators. Walk generated
// and ignored files directly, without globs or following links outside the tree.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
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
    const { name = 'picomatch', link, version, resolved, integrity } = packages[copies[0]];
    assert.equal(name, 'picomatch');
    assert.ok(!link, 'Linked matcher is not a verified archive');
    assert.deepEqual({ version, resolved, integrity }, expected, 'Unreviewed picomatch archive');
}

// Match every executable file, including both public entry points, before
// loading either the Yarn backport or the separately pinned npm consumer copy.
export function checkInstalledMatcher(directory, allowUpstream = false) {
    const base = join(realpathSync(dirname(directory)), 'picomatch');
    const read = file => {
        const path = join(directory, file);
        assert.equal(realpathSync(path), join(base, file), 'Redirected picomatch file');
        assert.ok(lstatSync(path).isFile(), 'Expected a regular picomatch file');
        return readFileSync(path);
    };
    const { name, version, main, exports } = JSON.parse(read('package.json'));
    assert.deepEqual([name, version, main, exports], ['picomatch', matcherPin.version, 'index.js', undefined]);
    const hash = createHash('sha256');
    for (const file of ['index.js', 'posix.js', 'lib/constants.js', 'lib/parse.js', 'lib/picomatch.js', 'lib/scan.js', 'lib/utils.js']) {
        hash.update(createHash('sha256').update(read(file)).digest());
    }
    const digest = hash.digest('hex');
    assert.ok(
        digest === 'af2f04efc9e28aa0a64235bffb6d2dec7adb8c69491ab39962398e68f11bd0a3' ||
            (allowUpstream && digest === 'e3311cfaa172f83e4804d23e855cbe834d353de356fa62be6e68d17db9cccbfc'),
        'Unreviewed installed picomatch code',
    );
}

function checkName(value) {
    if (/[\r\n\u2028\u2029]/u.test(value)) throw new Error('Line terminator in build path');
}

function checkBuildEntry(directory, entry) {
    checkName(entry.name);
    if (entry.name === 'picomatch' && basename(directory) === 'node_modules') {
        checkInstalledMatcher(join(directory, entry.name), true);
    }
    if (entry.isSymbolicLink()) checkName(readlinkSync(join(directory, entry.name)));
}

export function checkBuildPaths(root) {
    const pending = [root];
    while (pending.length) {
        const current = pending.pop();
        for (const entry of readdirSync(current, { withFileTypes: true })) {
            if (current === root && entry.name === '.git') continue;
            checkBuildEntry(current, entry);
            if (entry.isDirectory()) pending.push(join(current, entry.name));
        }
    }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) checkBuildPaths(process.argv[2] ?? join(import.meta.dirname, '..'));
