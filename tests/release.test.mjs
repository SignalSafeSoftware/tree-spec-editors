import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { approve, channel, diagnostics, prepare, replay } from '../scripts/release.mjs';

const repo = {full_name: 'owner/example'};
function fixture(version, label, approval) {
    const pkg = {name: '@signalsafe/example', version, status: 'unpublished'};
    const env = {
        GITHUB_ACTOR_ID: '13615806', GITHUB_ACTOR: 'owner', GITHUB_TRIGGERING_ACTOR: 'owner',
        GITHUB_REF: 'refs/heads/main', GITHUB_SHA: 'merge', GITHUB_REPOSITORY: repo.full_name,
        GITHUB_RUN_ID: '10', GITHUB_RUN_ATTEMPT: '1', RELEASE_APPROVAL: approval,
        RELEASE_CANDIDATE: pkg.name + '@' + version,
    };
    const pr = {merged: true, merge_commit_sha: 'merge', base: {repo, ref: 'main'}, head: {repo},
        labels: [{name: 'documentation'}, {name: 'release:' + label}]};
    const receipt = {publish: false, revision: 'merge', runId: '10', runAttempt: '1', packages: [pkg]};
    return {env, pr, receipt};
}

test('one fresh owner dispatch approves only the matching version and channel', () => {
    for (const [version, label] of [['1.0.0', 'stable'], ['1.0.0-alpha.1', 'alpha'], ['1.0.0-beta.0', 'beta'],
        ['1.0.0-rc.1', 'next'], ['1.0.0-next.3', 'next']]) {
        const stable = label === 'stable';
        const {env, pr, receipt} = fixture(version, label, stable ? 'production' : 'prerelease');
        assert.equal(approve(env, 'merge', pr, receipt), stable ? 'latest' : label);
        for (const wrong of ['none', stable ? 'prerelease' : 'production']) {
            assert.throws(() => approve({...env, RELEASE_APPROVAL: wrong}, 'merge', pr, receipt));
        }
    }
    for (const invalid of ['1.0.0-rc', '01.0.0', '1.0.0-beta.01', '1.0.0-foo.1', '1.0.0+local']) {
        assert.throws(() => channel(invalid));
    }
});

test('rejects stale, unauthorized, ambiguous and occupied requests', () => {
    const {env, pr, receipt} = fixture('1.2.3', 'stable', 'production');
    assert.throws(() => approve(env, 'old', pr, receipt));
    for (const change of [{GITHUB_ACTOR_ID: '1'}, {GITHUB_TRIGGERING_ACTOR: 'other'}, {GITHUB_RUN_ATTEMPT: '2'},
        {RELEASE_CANDIDATE: 'wrong'}, {GITHUB_REF: 'refs/heads/untrusted'}]) {
        assert.throws(() => approve({...env, ...change}, 'merge', pr, receipt));
    }
    for (const change of [{merged: false}, {merge_commit_sha: 'old'}, {head: {repo: {full_name: 'fork'}}},
        {labels: []}, {labels: [...pr.labels, {name: 'release:next'}]}, {labels: [{name: 'release:unknown'}]}]) {
        assert.throws(() => approve(env, 'merge', {...pr, ...change}, receipt));
    }
    for (const change of [{runAttempt: '2'}, {runId: '11'}, {revision: 'old'}, {publish: true},
        {packages: [{...receipt.packages[0], status: 'occupied'}]}]) {
        assert.throws(() => approve(env, 'merge', pr, {...receipt, ...change}));
    }
});

test('Yarn diagnostics remain visible alongside file progress', () => {
    const warning = '{"file":"README.md","warning":"example"}';
    assert.deepEqual(diagnostics(['{"file":"README.md"}', warning]), [warning]);
});

test('Yarn rehearses only consumer-tested bytes and stages only an explicit request', () => {
    const root = mkdtempSync(join(tmpdir(), 'release-fixture-'));
    try {
        const dir = JSON.parse(readFileSync('package.json')).workspaces[0];
        const pkg = JSON.parse(readFileSync(join(dir, 'package.json')));
        const file = pkg.name.slice(1).replace('/', '-') + '-' + pkg.version + '.tgz';
        const archive = join(root, file);
        mkdirSync(join(root, 'package'));
        writeFileSync(join(root, 'package/package.json'), JSON.stringify(pkg));
        writeFileSync(join(root, 'package/README.md'), 'Tested package');
        execFileSync('/usr/bin/tar', ['-czf', archive, '-C', root, 'package/package.json', 'package/README.md'],
            {env: {...process.env, COPYFILE_DISABLE: '1'}});
        const sha256 = createHash('sha256').update(readFileSync(archive)).digest('hex');
        const receipt = {packages: [{name: pkg.name, version: pkg.version, sha256}, {name: 'python-only'}]};
        const env = {RUNNER_TEMP: root, GITHUB_REF: 'refs/heads/main', RELEASE_APPROVAL: 'none', RELEASE_CANDIDATE: ''};
        const dest = join(root, 'yarn-candidate');
        prepare(root, receipt, env);
        assert(!existsSync(dest));
        env.RELEASE_CANDIDATE = pkg.name + '@' + pkg.version;
        assert.throws(() => prepare(root, receipt, env));
        env.DIST_TAG = channel(pkg.version);
        env.RELEASE_APPROVAL = env.DIST_TAG === 'latest' ? 'production' : 'prerelease';
        prepare(root, receipt, env);
        receipt.packages[0] = {name: pkg.name, version: pkg.version, files: {[file]: {sha256}}};
        replay(dest, receipt, env);
        assert.throws(() => replay(dest, receipt, {...env, DIST_TAG: 'wrong'}));
        writeFileSync(join(dest, file), 'tampered');
        assert.throws(() => replay(dest, receipt, env), /digest changed/);
    } finally {
        rmSync(root, {force: true, recursive: true});
    }
});
