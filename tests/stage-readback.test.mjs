import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { readStageEvidence } from '../scripts/stage-readback.mjs';

const registry = 'https://registry.npmjs.org';
const sha = data => createHash('sha256').update(data).digest('hex');
const archive = Buffer.from('tested archive');
const name = '@signalsafe/example';
const version = '1.0.0-beta.1';
const stageId = '12345678-1234-4000-abcd-123456789012';
const key = name + '-' + version + '.sigstore';
const bundle = 'reviewed signature\n— log signature';
const staged = registry + '/-/stage';
const token = 'local-test-fixture';
const revision = 'a'.repeat(40);
const runId = '784';
const shasum = 'b'.repeat(40);

function fixture() {
    const approved = {name, version, revision, channel: 'beta', archive, sha256: sha(archive),
        integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64')};
    const receipt = {stageId, name, version, tag: 'beta', registry, access: 'public',
        staged: true, published: false, dryRun: false, provenance: true};
    const end = Date.now();
    const review = {token, runId, actor: 'GitHub Actions', stageId, start: end - 1000, end};
    const row = {id: stageId, packageName: name, version, tag: 'beta', createdAt: new Date(end).toISOString(),
        status: 'staged', shasum, access: 'public', actor: review.actor, actorType: 'trusted automation'};
    const attachment = {content_type: 'application/vnd.dev.sigstore.bundle.v0.3+json', length: bundle.length, data: bundle};
    const view = {...row, _attachments: {[key]: attachment}};
    const list = {items: [row], total: 1, page: 0, perPage: 100};
    return {approved, receipt, review, row, view, list, download: archive};
}

function harness(t) {
    const saved = {CI: process.env.CI, GITHUB_ACTIONS: process.env.GITHUB_ACTIONS};
    delete process.env.CI;
    delete process.env.GITHUB_ACTIONS;
    t.after(() => {
        for (const [key, value] of Object.entries(saved)) {
            if (value !== undefined) process.env[key] = value;
            else delete process.env[key];
        }
    });
    const paths = [];
    let f;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(options.headers.Authorization, 'Bearer ' + token);
        assert.equal(options.method, 'GET');
        assert.equal(options.redirect, 'error');
        assert.equal(options.cache, 'no-store');
        assert(url.startsWith(staged));
        paths.push(url.slice(staged.length));
        if (f.fail) throw new Error(token);
        if (f.raw) return new Response(f.raw);
        if (url.endsWith('/tarball')) return new Response(f.download);
        if (url.endsWith('/' + stageId)) return Response.json(f.view);
        return Response.json(f.list);
    });
    return {paths, run(change = () => {}) {
        f = fixture();
        change(f);
        return readStageEvidence(f.approved, f.receipt, f.review, shasum);
    }};
}

test('reads a unique stage and identifies whether npm returned a signature', async t => {
    const {paths, run} = harness(t);
    const result = await run(f => { delete f.view.status; });
    assert.deepEqual(paths, ['?package=%40signalsafe%2Fexample&page=0&perPage=100',
        '/' + stageId + '/tarball', '/' + stageId]);
    assert.deepEqual(result, {stageId, registryBundleSHA256: sha(bundle)});
    assert.deepEqual(await run(), result);
    assert.deepEqual(await run(f => { delete f.view._attachments; }), {stageId, registryBundleSHA256: null});
});

test('refuses CI, stale approvals and mismatched inputs before contacting the registry', async t => {
    const {paths, run} = harness(t);
    for (const key of ['CI', 'GITHUB_ACTIONS']) {
        process.env[key] = 'true';
        await assert.rejects(run(), /outside CI/);
        delete process.env[key];
    }
    for (const [field, keys] of Object.entries({
        approved: ['name', 'version', 'channel', 'sha256', 'integrity', 'revision'],
        receipt: Object.keys(fixture().receipt), review: ['actor', 'token', 'start', 'end', 'runId', 'stageId'],
    })) {
        for (const key of keys) await assert.rejects(run(f => { delete f[field][key]; }));
    }
    for (const change of [
        f => { f.review.start = 1; }, f => { f.review.start = f.review.end + 1; },
        f => { f.review.end += 100000; }, f => { f.review.actor = ' '; },
        f => { f.review.token += '\nheader'; }, f => { f.receipt.stageId = '../approve'; },
        f => { f.receipt.dryRun = true; }, f => { f.receipt.published = true; },
        f => { f.approved.archive = Buffer.from('other'); }, f => { f.approved.archive = Buffer.alloc(0); },
    ]) await assert.rejects(run(change));
    assert.deepEqual(paths, []);
});

test('fails closed on incomplete, duplicate, substituted or ambiguous stages', async t => {
    const {run} = harness(t);
    await assert.rejects(run(f => { f.fail = true; }), {message: 'Authenticated npm stage read failed'});
    await assert.rejects(run(f => { f.raw = '{"total":1,"total":0}'; }), /Ambiguous/);
    for (const field of ['row', 'view']) {
        for (const key of Object.keys(fixture().row)) {
            await assert.rejects(run(f => { f[field][key] = 'different'; }));
        }
    }
    for (const change of [
        f => { f.list.total = 2; }, f => { f.list.total = 0; }, f => { f.list.total = 1001; },
        f => { f.list.total = '1'; }, f => { f.list.page = 1; }, f => { f.list.perPage = 1; },
        f => { f.list.total = 2; f.list.items.push(f.row); },
        f => { f.row.id = '01234567' + stageId.slice(8); },
        f => { f.download = Buffer.from('other archive'); }, f => { f.download = Buffer.alloc(100); },
        f => { f.row.createdAt = f.view.createdAt = '2000-01-01T00:00:00.000Z'; },
        f => { f.row.createdAt = f.view.createdAt = new Date(f.review.end + 1).toISOString(); },
        f => { f.row.createdAt = f.view.createdAt = new Date(f.review.end).toISOString().replace('Z', '+00:00'); },
        f => { f.view._attachments['extra.sigstore'] = {}; },
        f => { f.view._attachments[key].content_type = 'text/plain'; },
        f => { f.view._attachments[key].length++; },
        f => { f.view._attachments[key].extra = true; },
        f => { f.view._attachments[key].length = 0; f.view._attachments[key].data = ''; },
        f => { f.view._attachments[key].data = '—'.repeat(350000); f.view._attachments[key].length = 350000; },
        f => { f.view._attachments = {}; }, f => { f.view._attachments = null; },
        f => { f.view._attachments = []; }, f => { f.view.provenance = false; },
        f => { f.list._attachments = {}; }, f => { f.row._attachments = {}; }, f => { f.list.items.push(f.row); },
        f => { f.review.actor = f.row.actor = f.view.actor = 'other automation'; },
        f => { f.list.total = 101; }, f => { f.row.shasum = f.view.shasum = 'c'.repeat(40); },
        f => { f.review.stageId = '01234567' + stageId.slice(8); },
    ]) await assert.rejects(run(change));
});
