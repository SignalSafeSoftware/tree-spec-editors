// Independent maintainer review only. Never run with a CI publisher identity.
// No approval operation exists here. A successful readback is evidence only.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { channel } from './release.mjs';

const registry = 'https://registry.npmjs.org';
const digest = data => createHash('sha256').update(data).digest('hex');
const hash = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

async function read(token, suffix, limit) {
    // Only fixed registry endpoints. Never use a registry-returned download URL.
    try {
        const response = await fetch(registry + '/-/stage' + suffix, {
            method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000),
            headers: {Authorization: 'Bearer ' + token},
        });
        assert.equal(response.status, 200);
        const chunks = [];
        let length = 0;
        for await (const chunk of response.body) {
            length += chunk.length;
            assert(length <= limit);
            chunks.push(chunk);
        }
        return Buffer.concat(chunks);
    } catch {
        throw new Error('Authenticated npm stage read failed');
    }
}

async function record(token, suffix) {
    const data = await read(token, suffix, 2 * 1024 * 1024);
    try {
        // Compact responses are a strict local profile, not an npm guarantee.
        const json = JSON.parse(data);
        // Refuse duplicate keys, invalid UTF-8 and ambiguous representations.
        assert(Buffer.from(JSON.stringify(json)).equals(data));
        return json;
    } catch {
        throw new Error('Ambiguous npm stage metadata');
    }
}

async function listed(token, name, version, id) {
    const ids = new Set();
    let total, match, page = 0;
    do {
        const query = new URLSearchParams({package: name, page, perPage: 100});
        const result = await record(token, '?' + query);
        total ??= result.total;
        assert(Number.isSafeInteger(total) && total > 0 && total <= 1000);
        assert.equal(result.page, page);
        assert.equal(result.total, total);
        assert.equal(result.perPage, 100);
        assert(Array.isArray(result.items));
        assert.equal(result.items.length, Math.min(100, total - ids.size));
        for (const row of result.items) {
            assert.match(row.id, uuid);
            assert(!ids.has(row.id), 'Duplicate stage');
            ids.add(row.id);
            assert.equal(row.packageName, name);
            if (row.version === version) {
                assert.equal(row.id, id, 'Conflicting stage ID');
                match = row;
            }
        }
        page++;
    } while (ids.size < total);
    assert(match, 'Stage missing');
    return match;
}

function checkBundle(view, key, expected) {
    // npm's documented view does not guarantee signature readback. Stay on
    // hold unless the registry itself supplies the reviewed attachment.
    const bundle = view._attachments?.[key];
    assert(bundle, 'Missing authenticated stage provenance. Keep publication on hold.');
    assert.deepEqual(Object.keys(view._attachments), [key], 'Unexpected stage attachments');
    assert.equal(bundle.content_type, 'application/vnd.dev.sigstore.bundle.v0.3+json');
    assert.equal(typeof bundle.data, 'string');
    assert.equal(bundle.length, Buffer.byteLength(bundle.data));
    assert.equal(digest(bundle.data), expected, 'Staged signature differs');
}

// approved and proof must come from the same independently verified public
// transfer. Use the actual Yarn stage response and trusted run timestamps.
export async function verifyStageReadback(approved, receipt, proof, {token, actor, start, end, runId}) {
    assert(!process.env.CI && !process.env.GITHUB_ACTIONS, 'Maintainer review outside CI required');
    assert(typeof token === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(token), 'Missing maintainer access');
    assert(typeof actor === 'string' && actor.trim() !== '');
    assert(Number.isSafeInteger(start) && Number.isSafeInteger(end));
    assert(start <= end && end <= Date.now() && Date.now() - start < 86400000);
    const {name, version, revision, sha256, integrity} = approved;
    assert(Buffer.isBuffer(approved.archive));
    assert(approved.archive.length > 0 && approved.archive.length <= 16 * 1024 * 1024);
    const archive = Buffer.from(approved.archive);
    assert.equal(typeof version, 'string');
    assert.match(name, /^@signalsafe\/[a-z0-9-]+$/);
    assert.equal(approved.channel, channel(version));
    assert.equal(sha256, digest(archive));
    assert.equal(integrity, 'sha512-' + createHash('sha512').update(archive).digest('base64'));
    assert.match(revision, /^[a-f0-9]{40}$/);
    assert.match(runId, /^[1-9][0-9]{0,19}$/);
    const claims = {name, version, channel: approved.channel, revision, runId, sha256, integrity,
        decision: 'hold', provenanceVerified: true, publish: false, staged: false};
    for (const [key, value] of Object.entries(claims)) assert.equal(proof[key], value);
    const {bodySHA256, bundleSHA256} = proof;
    assert.match(bodySHA256, hash);
    assert.match(bundleSHA256, hash);
    const {stageId} = receipt;
    assert.match(stageId, uuid);
    const staged = {name, version, tag: approved.channel, registry, access: 'public',
        staged: true, published: false, dryRun: false, provenance: true};
    for (const [key, expected] of Object.entries(staged)) assert.equal(receipt[key], expected);

    // The list documents the stage state. Detail may omit it. Do not accept
    // a contradicting state or a principal other than the reviewed automation.
    const row = await listed(token, name, version, stageId);
    assert.equal(row.status, 'staged');
    const downloaded = await read(token, '/' + stageId + '/tarball', archive.length);
    assert(downloaded.equals(archive), 'Staged archive differs');
    const view = await record(token, '/' + stageId);
    if (Object.hasOwn(view, 'status')) assert.equal(view.status, 'staged');
    const expected = {id: stageId, packageName: name, version, tag: staged.tag, actor,
        actorType: 'trusted automation', access: 'public', createdAt: row.createdAt};
    for (const [key, value] of Object.entries(expected)) {
        assert.equal(row[key], value);
        assert.equal(view[key], value);
    }
    const time = Date.parse(row.createdAt);
    assert(start <= time && time <= end && new Date(time).toISOString() === row.createdAt);
    checkBundle(view, name + '-' + version + '.sigstore', bundleSHA256);
    return Object.freeze({decision: 'hold', publish: false, approval: false, stageId, revision, runId, sha256, bodySHA256, bundleSHA256});
}
