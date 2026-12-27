import assert from 'node:assert/strict';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {stagePlan} from '../scripts/stage.mjs';
import {successor} from '../scripts/release-policy.mjs';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';

const readme = '# Example\n©\n';
const hash = (data, alg = 'sha256', format = 'hex') => createHash(alg).update(data).digest(format);
const serialize = value => Buffer.from(JSON.stringify(value));

export function entry(path, data) {
    const payload = Buffer.from(data);
    const header = Buffer.alloc(512);
    header.write(path);
    for (const [offset, number] of [[100, 0o644], [108, 0], [116, 0], [329, 0], [337, 0]]) {
        header.write(number.toString(8).padStart(6, '0') + ' ', offset);
    }
    header.write(payload.length.toString(8).padStart(11, '0') + ' ', 124);
    header.write('03316406010 ', 136);
    header.fill(32, 148, 156);
    header.write('0', 156);
    header.write('ustar', 257);
    header.write('00', 263);
    header.write(header.reduce((a, b) => a + b).toString(8).padStart(6, '0') + ' \0', 148);
    return Buffer.concat([header, payload, Buffer.alloc((512 - payload.length % 512) % 512)]);
}

export const pack = (...entries) => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));

export function fixture(version = '1.0.0', channel = 'latest', overrides = {}, revision = 'a'.repeat(40), name = '@signalsafe/platform-core') {
    const url = 'https://registry.npmjs.org/-/stage/package/' + name.replaceAll('/', '%2f');
    const pkg = {name, version, publishConfig: {access: 'public'}, ...overrides};
    const archive = pack(entry('package/LICENSE', 'fixture'), entry('package/dist/index.js', 'export {};'), entry('package/package.json', JSON.stringify(pkg, null, 2)), entry('package/README.md', readme));
    const integrity = 'sha512-' + hash(archive, 'sha512', 'base64');
    const approved = {name, version, revision, channel, sha256: hash(archive), integrity, archive};
    const file = name + '-' + version + '.tgz';
    const attachment = {content_type: 'application/octet-stream', data: archive.toString('base64'), length: archive.length};
    const dist = {shasum: hash(archive, 'sha1'), integrity, tarball: 'https://registry.npmjs.org/' + name + '/-/' + file};
    const published = {...pkg, _id: name + '@' + version, gitHead: revision, dist};
    const data = {
        _id: name, _attachments: {[file]: attachment}, name, access: 'public', 'dist-tags': {[channel]: version},
        versions: {[version]: published}, readme,
    };
    const request = {method: 'POST', url, body: serialize(data)};
    return {approved, request, data, file, published, attachment};
}

export function verifyStageFixture(root, env, receipt, replayed, file) {
    const repo = {full_name: successor.name, id: successor.id, owner: {id: 274973613},
        default_branch: 'main', visibility: 'public', private: false, archived: false, fork: false};
    const sha = 'a'.repeat(40);
    const inputs = {package: successor.selector, release_candidate: env.RELEASE_CANDIDATE, release_approval: env.RELEASE_APPROVAL};
    const pr = {merged: true, merge_commit_sha: sha, base: {ref: 'main', repo}, head: {repo},
        labels: [{name: 'release:' + (env.DIST_TAG === 'latest' ? 'stable' : env.DIST_TAG)}]};
    const event = join(root, 'event.json');
    const bytes = JSON.stringify({...receipt, revision: sha});
    mkdirSync(join(root, 'candidate'));
    mkdirSync(join(root, 'evidence'));
    writeFileSync(join(root, 'candidate', file), replayed.archive);
    writeFileSync(join(root, 'evidence/rehearsal.json'), bytes);
    writeFileSync(join(root, 'pr.json'), JSON.stringify(pr));
    writeFileSync(event, JSON.stringify({repository: repo, inputs}));
    const dispatch = {...env, GITHUB_EVENT_PATH: event, RUNNER_ENVIRONMENT: 'github-hosted',
        RECEIPT_SHA: createHash('sha256').update(bytes).digest('hex'), RECEIPT_ID: '2', CANDIDATE_ID: '3',
        GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF_PROTECTED: 'true',
        GITHUB_WORKFLOW_REF: successor.name + '/.github/workflows/ci.yml@refs/heads/main',
        GITHUB_SHA: sha, GITHUB_WORKFLOW_SHA: sha, GITHUB_RUN_ID: receipt.runId, GITHUB_RUN_ATTEMPT: '1',
        GITHUB_ACTOR: 'denverprogrammer', GITHUB_TRIGGERING_ACTOR: 'denverprogrammer', GITHUB_ACTOR_ID: '13615806',
        GITHUB_REPOSITORY: successor.name, GITHUB_REPOSITORY_ID: String(successor.id), GITHUB_REPOSITORY_OWNER_ID: '274973613'};
    for (const change of [{RECEIPT_SHA: 'bad'}, {CANDIDATE_ID: '2'}, {GITHUB_WORKFLOW_SHA: 'bad'},
        {RUNNER_ENVIRONMENT: 'self-hosted'}, {RECEIPT_ID: '00'}]) {
        assert.throws(() => stagePlan({...dispatch, ...change}, sha));
    }
    const plan = stagePlan(dispatch, sha);
    assert.deepEqual(plan.approved, {...replayed, revision: sha});
    assert.equal(plan.decision, 'hold');
    assert.deepEqual(plan.args, ['npm', 'publish', '--staged', '--provenance', '--access', 'public', '--tag', env.DIST_TAG, '--json']);
}
