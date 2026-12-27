import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { verifyStageReadback } from '../scripts/stage-readback.mjs';

const registry = 'https://registry.npmjs.org';
const sha = data => createHash('sha256').update(data).digest('hex');
const archive = Buffer.from('tested archive');
const name = '@signalsafe/example';
const version = '1.0.0-beta.1';
const stageId = '12345678-1234-4000-abcd-123456789012';
const key = name + '-' + version + '.sigstore';
const bundle = 'reviewed signature';
const staged = registry + '/-/stage';
const token = 'local-test-fixture';
const revision = 'a'.repeat(40);
const runId = '784';

function fixture() {
    const approved = {name, version, revision, channel: 'beta', archive, sha256: sha(archive),
        integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64')};
    const proof = {name, version, channel: 'beta', runId, revision, decision: 'hold', staged: false, publish: false,
        sha256: approved.sha256, integrity: approved.integrity, provenanceVerified: true,
        bodySHA256: sha('wire'), bundleSHA256: sha(bundle)};
    const receipt = {stageId, name, version, tag: 'beta', registry, access: 'public',
        staged: true, published: false, dryRun: false, provenance: true};
    const end = Date.now();
    const review = {token, runId, actor: 'reviewed actor', start: end - 1000, end};
    const row = {id: stageId, packageName: name, version, tag: 'beta', createdAt: new Date(end).toISOString(),
        status: 'staged', access: 'public', actor: review.actor, actorType: 'trusted automation'};
    const attachment = {content_type: 'application/vnd.dev.sigstore.bundle.v0.3+json', length: bundle.length, data: bundle};
    const view = {...row, _attachments: {[key]: attachment}};
    const list = {items: [row], total: 1, page: 0, perPage: 100};
    return {approved, receipt, proof, review, row, view, list, download: archive};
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
        if (f.next && url.includes('page=1')) return Response.json(f.next);
        return Response.json(f.list);
    });
    return {paths, run(change = () => {}) {
        f = fixture();
        change(f);
        return verifyStageReadback(f.approved, f.receipt, f.proof, f.review);
    }};
}

test('reads the entire authenticated list, archive and matching signed view without approving', async t => {
    const {paths, run} = harness(t);
    const result = await run(f => {
        f.next = {...f.list, total: 101, page: 1};
        f.list.total = 101;
        f.list.items = Array.from({length: 100}, (_, i) => ({...f.row, version: '2.0.' + i,
            id: String(i).padStart(8, '0') + stageId.slice(8)}));
        delete f.view.status;
    });
    assert.deepEqual(paths, ['?package=%40signalsafe%2Fexample&page=0&perPage=100',
        '?package=%40signalsafe%2Fexample&page=1&perPage=100', '/' + stageId + '/tarball', '/' + stageId]);
    assert.deepEqual(result, {decision: 'hold', publish: false, approval: false, stageId, runId, revision,
        sha256: sha(archive), bodySHA256: sha('wire'), bundleSHA256: sha(bundle)});
    assert.deepEqual(await run(), result);
});

test('refuses CI, stale approvals and mismatched inputs before contacting the registry', async t => {
    const {paths, run} = harness(t);
    for (const key of ['CI', 'GITHUB_ACTIONS']) {
        process.env[key] = 'true';
        await assert.rejects(run(), /outside CI/);
        delete process.env[key];
    }
    for (const [field, keys] of Object.entries({
        proof: Object.keys(fixture().proof),
        approved: ['name', 'version', 'channel', 'sha256', 'integrity', 'revision'],
        receipt: Object.keys(fixture().receipt), review: ['actor', 'token', 'start', 'end', 'runId'],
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

test('fails closed on incomplete, duplicate, substituted or unsigned stages', async t => {
    const {run} = harness(t);
    await assert.rejects(run(f => { f.fail = true; }), {message: 'Authenticated npm stage read failed'});
    await assert.rejects(run(f => { f.raw = '{"total":1,"total":0}'; }), /Ambiguous/);
    await assert.rejects(run(f => { delete f.view._attachments; }), /Missing authenticated stage provenance/);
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
        f => { f.view._attachments[key].data = 'x'.repeat(bundle.length); },
    ]) await assert.rejects(run(change));
});
