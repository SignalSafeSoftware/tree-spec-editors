import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { approve, channel, diagnostics, packageFiles, packForConsumer, prepare, replay, verifyDispatch } from '../scripts/release.mjs';
import { verifyStageFixture } from './transfer-fixture.mjs';
import { successor } from '../scripts/release-policy.mjs';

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

test('public rehearsal requires a fresh owner dispatch on the exact protected successor', () => {
    const {env} = fixture('1.0.0', 'stable', 'production');
    Object.assign(env, {
        GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_PROTECTED: 'true',
        GITHUB_WORKFLOW_REF: successor.name + '/.github/workflows/ci.yml@refs/heads/main',
        GITHUB_SHA: 'a'.repeat(40), GITHUB_WORKFLOW_SHA: 'a'.repeat(40),
        GITHUB_ACTOR: 'denverprogrammer', GITHUB_TRIGGERING_ACTOR: 'denverprogrammer',
        GITHUB_REPOSITORY: successor.name, GITHUB_REPOSITORY_ID: String(successor.id),
        GITHUB_REPOSITORY_OWNER_ID: '274973613',
    });
    const repository = {
        full_name: successor.name, id: successor.id, owner: {id: 274973613}, default_branch: 'main',
        visibility: 'public', private: false, archived: false, fork: false,
    };
    const inputs = {release_candidate: env.RELEASE_CANDIDATE, release_approval: 'production', package: successor.selector};
    const event = {repository, inputs};
    verifyDispatch(env, event);
    for (const key of Object.keys(env)) {
        if (key !== 'GITHUB_RUN_ID') {
            assert.throws(() => verifyDispatch({...env, [key]: 'wrong'}, event));
        }
    }
    for (const key of Object.keys(repository)) {
        assert.throws(() => verifyDispatch(env, {...event, repository: {...repository, [key]: true}}));
    }
    assert.throws(() => verifyDispatch(env, {...event, inputs: {...inputs, package: 'subset'}}));
    delete inputs.package;
    if (successor.selector) assert.throws(() => verifyDispatch(env, event));
    else verifyDispatch(env, event);
});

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
    for (const change of [{staged: true}, {decision: 'release'}]) {
        assert.throws(() => approve(env, 'merge', pr, {...receipt, ...change}), /Unexpected rehearsal receipt/);
    }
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

test('package members follow workspace rules and preserve unambiguous names', () => {
    const manifest = 'package/package.json';
    const rules = ['dist', 'src/**/*.css', 'docs', '!docs/examples', 'README.md'];
    const paths = ['dist/index.js', 'src/theme/base.css', 'docs/guide.md'];
    const check = (...names) => packageFiles([manifest, ...names.map(file => 'package/' + file)], rules);
    assert.deepEqual(check(...paths), ['package.json', ...paths]);
    for (const name of ['dist//file', 'dist/./file', 'dist/../file', 'dist\\file', 'dist/.env', 'dist/file.']) {
        assert.throws(() => check(name), /Unsafe archive member/);
    }
    for (const name of ['src/private.js', 'README.md/nested', 'external.js']) {
        assert.throws(() => check(name), /outside workspace allowlist/);
    }
    assert.throws(() => check('docs/examples/test.md'), /Excluded archive member/);
    assert.throws(() => check('docs/examples'), /Excluded archive member/);
    assert.throws(() => check('dist/A', 'dist/a'), /Duplicate archive member/);
    assert.throws(() => packageFiles(['other/package.json'], rules), /Expected package root/);
    assert.throws(() => packageFiles([], rules), /Missing package manifest/);
});

test('Yarn rehearses only consumer-tested bytes and stages only an explicit request', () => {
    const root = mkdtempSync(join(tmpdir(), 'release-fixture-'));
    try {
        const dir = JSON.parse(readFileSync('package.json')).workspaces[0];
        const pkg = JSON.parse(readFileSync(join(dir, 'package.json')));
        const file = pkg.name.slice(1).replace('/', '-') + '-' + pkg.version + '.tgz';
        const archive = join(root, file);
        mkdirSync(join(root, 'package'));
        writeFileSync(join(root, 'package/README.md'), 'Tested package');
        const hash = format => createHash(format).update(readFileSync(archive));
        const seed = {...pkg, filename: file, integrity: 'invalid', files: [{path: 'package.json'}, {path: 'README.md'}]};
        function pack(manifest, extra = []) {
            writeFileSync(join(root, 'package/package.json'), JSON.stringify(manifest));
            execFileSync('/usr/bin/tar', ['-czf', archive, '-C', root, 'package/package.json', 'package/README.md', ...extra],
                {env: {...process.env, COPYFILE_DISABLE: '1'}});
        }
        function convert() {
            seed.integrity = 'sha512-' + hash('sha512').digest('base64');
            return packForConsumer(root, seed);
        }
        pack(pkg);
        assert.throws(() => packForConsumer(root, seed), /Invalid npm seed/);
        pack({...pkg, scripts: {...pkg.scripts, prepack: 'exit 1'}});
        assert.throws(convert, /Unexpected publishing hook/);
        pack({...pkg, scripts: {...pkg.scripts, prepare: 'exit 1'}});
        assert.throws(convert, /Unexpected npm hook/);
        pack({...pkg, publishConfig: {access: 'public', registry: 'https://example.invalid'}});
        assert.throws(convert, /Unexpected publish configuration/);
        pack({...pkg, description: 'changed'});
        assert.throws(convert, /manifest differs/);
        writeFileSync(join(root, 'package/.npmrc'), 'registry=https://example.invalid');
        pack(pkg, ['package/.npmrc']);
        assert.throws(convert, /Unsafe archive member/);
        pack(pkg, ['package/README.md']);
        assert.throws(convert, /Duplicate archive member|regular package files/);
        for (const separator of ['\r', '\n', '\u2028', '\u2029']) {
            const name = 'package/README' + separator + 'copy.md';
            writeFileSync(join(root, name), 'unexpected');
            pack(pkg, [name]);
            assert.throws(convert, /Unsafe archive member/);
        }
        symlinkSync('README.md', join(root, 'package/link'));
        linkSync(join(root, 'package/README.md'), join(root, 'package/hardlink'));
        for (const link of ['package/link', 'package/hardlink']) {
            pack(pkg, [link]);
            assert.throws(convert, /regular package files/);
        }
        pack(pkg);
        seed.integrity = 'sha512-' + hash('sha512').digest('base64');
        assert.throws(() => packForConsumer(root, {...seed, files: []}), /seed file list/);
        const seal = {name: pkg.name, version: pkg.version, filename: file, integrity: convert(), sha256: hash('sha256').digest('hex')};
        const receipt = {publish: false, revision: 'merge', runId: '10', runAttempt: '1', packages: [seal]};
        const env = {RUNNER_TEMP: root, GITHUB_REF: 'refs/heads/main', RELEASE_APPROVAL: 'none', RELEASE_CANDIDATE: ''};
        const dest = join(root, 'yarn-candidate');
        assert.throws(() => prepare(root, {...receipt, publish: true}, env));
        assert.throws(() => prepare(root, {publish: false, packages: receipt.packages}, env), /Unexpected rehearsal receipt/);
        assert.throws(() => packForConsumer(root, {...seed, filename: '../other.tgz'}));
        prepare(root, receipt, env);
        assert(!existsSync(dest));
        env.RELEASE_CANDIDATE = pkg.name + '@' + pkg.version;
        assert.throws(() => prepare(root, receipt, env));
        receipt.packages[0].status = 'occupied';
        assert.throws(() => prepare(root, receipt, env), /unused package version/);
        receipt.packages[0].status = 'unpublished';
        assert.throws(() => prepare(root, receipt, env));
        env.DIST_TAG = channel(pkg.version);
        env.RELEASE_APPROVAL = env.DIST_TAG === 'latest' ? 'production' : 'prerelease';
        prepare(root, receipt, env);
        assert.deepEqual(readFileSync(join(dest, file)), readFileSync(archive));
        const replayed = replay(dest, receipt, env);
        assert.equal(replayed.sha256, seal.sha256);
        verifyStageFixture(root, env, receipt, replayed, file);
        assert.throws(() => replay(dest, {...receipt, packages: [{...seal, filename: 'other.tgz'}]}, env));
        assert.throws(() => replay(dest, {...receipt, publish: true}, env));
        assert.throws(() => replay(dest, {...receipt, staged: true}, env), /Unexpected rehearsal receipt/);
        writeFileSync(join(dest, 'extra'), '');
        assert.throws(() => replay(dest, receipt, env), /Unexpected candidate/);
        rmSync(join(dest, 'extra'));
        rmSync(join(dest, file));
        symlinkSync(archive, join(dest, file));
        assert.throws(() => replay(dest, receipt, env), /regular archive/);
        rmSync(join(dest, file));
        writeFileSync(join(dest, file), readFileSync(archive));
        assert.throws(() => replay(dest, receipt, {...env, DIST_TAG: 'wrong'}));
        const changed = readFileSync(archive);
        // Change only gzip mtime. Even a valid receipt for equivalent contents
        // cannot replace the canonical Yarn archive at replay.
        changed[4] ^= 1;
        writeFileSync(archive, changed);
        writeFileSync(join(dest, file), changed);
        seal.sha256 = hash('sha256').digest('hex');
        assert.throws(() => replay(dest, receipt, env), /integrity changed/);
        seal.integrity = 'sha512-' + hash('sha512').digest('base64');
        assert.throws(() => replay(dest, receipt, env), /bytes differ/);
        writeFileSync(join(dest, file), 'tampered');
        assert.throws(() => replay(dest, receipt, env), /digest changed/);
    } finally {
        rmSync(root, {force: true, recursive: true});
    }
});
