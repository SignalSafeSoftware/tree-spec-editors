// Independent maintainer review only. Never run with a CI publisher identity.
// No approval operation exists here. A successful readback is evidence only.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { channel } from './release.mjs';

const registry = 'https://registry.npmjs.org';
const digest = data => createHash('sha256').update(data).digest('hex');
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

async function singleStage(token, name) {
    const query = new URLSearchParams({package: name, page: 0, perPage: 100});
    const page = await record(token, '?' + query);
    assert.deepEqual(new Set(Object.keys(page)), new Set(['items', 'page', 'perPage', 'total']));
    assert.equal(page.page, 0);
    assert.equal(page.total, 1, 'Expected exactly one pending package stage');
    assert.equal(page.perPage, 100);
    assert(Array.isArray(page.items));
    assert.equal(page.items.length, 1);
    return page.items[0];
}

// npm normally exposes only metadata. If it supplies attachments they must
// contain exactly one valid signature, independently matched by reviewStage.
function bundleDigest(view, key) {
    if (!Object.hasOwn(view, '_attachments')) return null;
    const files = view._attachments;
    assert(files && Object.getPrototypeOf(files) === Object.prototype, 'Malformed stage attachments');
    assert.deepEqual(Object.keys(files), [key], 'Unexpected stage attachments');
    const bundle = files[key];
    assert.deepEqual(new Set(Object.keys(bundle)), new Set(['content_type', 'data', 'length']));
    assert.equal(bundle.content_type, 'application/vnd.dev.sigstore.bundle.v0.3+json');
    assert.equal(typeof bundle.data, 'string');
    assert.equal(bundle.length, bundle.data.length);
    assert(bundle.length > 0 && Buffer.byteLength(bundle.data) <= 1024 * 1024);
    return digest(bundle.data);
}

// A registry observation alone cannot establish provenance. Only reviewStage
// can bind these observations to the verified signed upload.
export async function readStageEvidence(approved, receipt, review, shasum) {
    const {token, actor, start, end, runId, stageId} = review;
    assert(!process.env.CI && !process.env.GITHUB_ACTIONS, 'Maintainer review outside CI required');
    assert(typeof token === 'string' && /^[A-Za-z0-9_-]{16,256}$/.test(token), 'Missing maintainer access');
    assert.equal(actor, 'GitHub Actions');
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
    assert.match(runId, /^[1-9]\d{0,19}$/);
    assert.match(stageId, uuid);
    // Check npm's legacy metadata against the verified POST, never as integrity evidence.
    assert.match(shasum, /^[a-f0-9]{40}$/);
    const staged = {stageId, name, version, tag: approved.channel, registry, access: 'public',
        staged: true, published: false, dryRun: false, provenance: true};
    for (const [key, expected] of Object.entries(staged)) assert.equal(receipt[key], expected);

    const row = await singleStage(token, name);
    assert.equal(row.status, 'staged');
    assert.equal(row.id, stageId);
    const downloaded = await read(token, '/' + stageId + '/tarball', archive.length);
    assert(downloaded.equals(archive), 'Staged archive differs');
    const view = await record(token, '/' + stageId);
    const expected = {id: stageId, packageName: name, version, tag: staged.tag, actor,
        actorType: 'trusted automation', access: 'public', createdAt: row.createdAt, shasum};
    // Only detail may omit status. Reject unexpected fields on either response.
    const details = {status: 'staged', ...view};
    delete details._attachments;
    assert(isDeepStrictEqual(row, {...expected, status: 'staged'}), 'Unexpected npm stage metadata');
    assert(isDeepStrictEqual(details, row), 'Stage list and detail disagree');
    const time = Date.parse(row.createdAt);
    assert(start <= time && time <= end && new Date(time).toISOString() === row.createdAt);
    return Object.freeze({stageId, registryBundleSHA256: bundleDigest(view, name + '-' + version + '.sigstore')});
}
