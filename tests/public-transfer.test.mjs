import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { stageGuard, reviewStage } from '../scripts/stage.mjs';
import { verifyPublicTransfer } from '../scripts/public-transfer.mjs';
import { successor } from '../scripts/release-policy.mjs';
import { packages } from '../scripts/workspaces.mjs';
import {exercisePublication} from './registry-evidence-cases.mjs';
import { fixture } from './transfer-fixture.mjs';

const cli = realpathSync(join(dirname(process.execPath), 'npm'));
const load = createRequire(join(dirname(cli), '../package.json'));
const hash = (bytes, alg = 'sha256') => createHash(alg).update(bytes).digest('hex');
const [name, workspace] = packages.entries().next().value;
const url = 'https://github.com/' + successor.name;
const ref = 'refs/heads/main';
const path = '.github/workflows/ci.yml';
const builder = url + '/' + path + '@' + ref;
const invocation = url + '/actions/runs/123/attempts/1';
const revision = 'a'.repeat(40);
const mediaType = 'application/vnd.dev.sigstore.bundle.v0.3+json';

function capture(directory = workspace.dir, version = '1.0.0', tag = 'latest') {
    const repository = {type: 'git', url: 'git+' + url + '.git', directory};
    const {approved, data, request} = fixture(version, tag, {repository}, revision, name);
    const statement = {
        _type: 'https://in-toto.io/Statement/v1',
        subject: [{name: 'pkg:npm/%40signalsafe/' + workspace.slug + '@' + version, digest: {sha512: hash(approved.archive, 'sha512')}}],
        predicateType: 'https://slsa.dev/provenance/v1',
        predicate: {
            buildDefinition: {
                buildType: 'https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1',
                externalParameters: {workflow: {ref, repository: url, path}},
                internalParameters: {github: {
                    event_name: 'workflow_dispatch', repository_id: String(successor.id), repository_owner_id: '274973613',
                }},
                resolvedDependencies: [{uri: 'git+' + url + '@' + ref, digest: {gitCommit: revision}}],
            },
            runDetails: {builder: {id: 'https://github.com/actions/runner/github-hosted'}, metadata: {invocationId: invocation}},
        },
    };
    const bundle = {
        mediaType,
        verificationMaterial: {
            certificate: {rawBytes: 'YWJj'},
            tlogEntries: [{
                logId: {keyId: 'YWJj'}, kindVersion: {kind: 'dsse', version: '0.0.1'},
                inclusionProof: {checkpoint: {envelope: 'test\n— log signature'}},
            }],
        },
        dsseEnvelope: {
            payload: Buffer.from(JSON.stringify(statement)).toString('base64'),
            payloadType: 'application/vnd.in-toto+json', signatures: [{sig: 'ZA=='}],
        },
    };
    function wire() {
        const encoded = JSON.stringify(bundle);
        data._attachments[name + '-' + version + '.sigstore'] = {
            content_type: mediaType, data: encoded, length: encoded.length,
        };
        return {...request, body: Buffer.from(JSON.stringify(data))};
    }
    return {approved, data, bundle, wire};
}

test('Yarn reports string length for the checkpoint, while the size limit counts bytes', async () => {
    const {approved, bundle, wire} = capture();
    const post = wire();
    const data = JSON.parse(post.body);
    const signature = data._attachments[name + '-1.0.0.sigstore'];
    assert.equal(Buffer.byteLength(signature.data), signature.length + 2);
    signature.length += 2;
    await assert.rejects(verifyPublicTransfer(approved, {...post, body: Buffer.from(JSON.stringify(data))}, '123'),
        /signature length/);
    bundle.verificationMaterial.tlogEntries[0].inclusionProof.checkpoint.envelope = '—'.repeat(350000);
    await assert.rejects(verifyPublicTransfer(approved, wire(), '123'), /signature size/);
});

test('preflight refuses envelope changes and missing transparency before any trust refresh', async () => {
    const {approved, wire, data, bundle} = capture();
    const post = wire();
    const wrong = capture('packages/unexpected');
    await assert.rejects(verifyPublicTransfer(wrong.approved, wrong.wire(), '123'), /archive origin/);
    for (const run of ['0123', '124', 123]) await assert.rejects(verifyPublicTransfer(approved, post, run));
    for (const request of [
        {...post, retry: true}, {...post, method: 'PUT'}, {...post, url: post.url + '?foo'},
        {...post, body: Buffer.concat([post.body, Buffer.from(' ')])},
    ]) await assert.rejects(verifyPublicTransfer(approved, request, '123'));
    await assert.rejects(verifyPublicTransfer(approved, post, '123'), /ASN|parse|length|buffer|offset|range/i);
    bundle.unexpected = true;
    await assert.rejects(verifyPublicTransfer(approved, wire(), '123'), /Ambiguous/);
    bundle.verificationMaterial.tlogEntries = [];
    await assert.rejects(verifyPublicTransfer(approved, wire(), '123'));
    data._attachments.extra = {};
    await assert.rejects(verifyPublicTransfer(approved, wire(), '123'));
});

async function exerciseReadback(t, plan, post, proof) {
    const {name, version, channel: tag} = plan.approved;
    const stageId = '12345678-1234-4000-abcd-123456789012';
    const receipt = {stageId, name, version, tag, registry: 'https://registry.npmjs.org', access: 'public',
        staged: true, published: false, dryRun: false, provenance: true};
    const end = Date.now();
    const review = {stageId, actor: 'GitHub Actions', token: 'local-test-fixture', start: end - 1000, end, runId: plan.runId};
    const {versions, _attachments} = JSON.parse(post.body);
    const row = {id: stageId, packageName: name, version, tag, access: 'public', actor: review.actor,
        actorType: 'trusted automation', status: 'staged', createdAt: new Date(end).toISOString(),
        shasum: versions[version].dist.shasum};
    const view = {...row};
    const saved = {CI: process.env.CI, GITHUB_ACTIONS: process.env.GITHUB_ACTIONS};
    delete process.env.CI;
    delete process.env.GITHUB_ACTIONS;
    t.after(() => {
        for (const [key, value] of Object.entries(saved)) if (value !== undefined) process.env[key] = value;
    });
    t.mock.method(globalThis, 'fetch', async url => {
        if (url.endsWith('/tarball')) return new Response(plan.approved.archive);
        if (url.endsWith(stageId)) return Response.json(view);
        return Response.json({items: [row], total: 1, page: 0, perPage: 100});
    });
    const read = () => reviewStage(plan, post, receipt, review);
    const result = await read();
    const {revision, runId, sha256, integrity, bodySHA256, bundleSHA256} = proof;
    assert.deepEqual(result, {decision: 'hold', approval: false, publish: false, postPublicationRequired: true,
        stageId, name, version, channel: tag, revision, runId, sha256, integrity, bodySHA256, bundleSHA256,
        registryBundle: 'unavailable'});
    const key = name + '-' + version + '.sigstore';
    view._attachments = {[key]: _attachments[key]};
    assert.deepEqual(await read(), {...result, registryBundle: 'matched'});
    view._attachments[key].data = 'x'.repeat(view._attachments[key].length);
    await assert.rejects(read(), /Staged signature differs/);
    delete view._attachments;
    const pending = read();
    receipt.stageId = '01234567' + stageId.slice(8);
    await assert.rejects(pending, /Changed review inputs/);
    await exercisePublication(t, plan, post, result, load);
}

test('verified bundle is bound to the full candidate, issuer, identity, claims and run', async t => {
    const {approved, bundle, wire} = capture();
    const claims = {
        9: builder, 10: revision, 11: 'github-hosted', 12: url, 13: revision, 14: ref, 15: String(successor.id),
        16: 'https://github.com/SignalSafeSoftware', 17: '274973613', 18: builder, 19: revision,
        20: 'workflow_dispatch', 21: invocation, 22: 'public',
    };
    const identity = {subjectAlternativeName: builder, extensions: {issuer: 'https://token.actions.githubusercontent.com'}};
    const caches = new Set();
    t.mock.method(load('@sigstore/tuf'), 'getTrustedRoot', async ({cachePath, forceCache}) => {
        assert.equal(forceCache, false);
        assert(existsSync(cachePath));
        assert(!caches.has(cachePath));
        caches.add(cachePath);
        return {certificateAuthorities: [], timestampAuthorities: [], tlogs: [], ctlogs: []};
    });
    t.mock.method(load('@sigstore/core').X509Certificate, 'parse', () => ({
        extension: oid => ({valueObj: {subs: [{value: Buffer.from(claims[oid.split('.').at(-1)])}]}}),
    }));
    // Real verifier refuses the unsigned bundle. Model only a successful library result below.
    await assert.rejects(verifyPublicTransfer(approved, wire(), '123'), /timestamp/i);
    t.mock.method(load('@sigstore/verify').Verifier.prototype, 'verify', function (entity) {
        if (entity.key.$case === 'public-key') {
            assert(this.trustMaterial.publicKey(entity.key.hint).validFor(new Date()));
            return {};
        }
        assert.equal(entity.key.$case, 'certificate');
        assert.equal(this.options.ctlogThreshold, 1);
        assert.equal(this.options.tlogThreshold, 1);
        assert.equal(this.options.timestampThreshold, 1);
        return {identity};
    });
    for (const edit of [
        post => { post.url += '?other'; },
        post => { post.method = 'PUT'; },
        post => { post.body[0] ^= 1; },
        (_, candidate) => { candidate.archive[0] ^= 1; },
        (_, candidate) => { candidate.revision = 'b'.repeat(40); },
    ]) {
        const candidate = {...approved, archive: Buffer.from(approved.archive)};
        const post = wire();
        const check = stageGuard({approved: candidate, runId: '123'});
        const pending = check(post);
        edit(post, candidate);
        await assert.rejects(pending);
        await assert.rejects(check(wire()), /already consumed/);
    }
    for (const defaults of [false, true]) {
        if (defaults) {
            bundle.dsseEnvelope.signatures[0].keyid = '';
            bundle.verificationMaterial.timestampVerificationData = {rfc3161Timestamps: []};
        }
        const post = wire();
        const plan = {approved, runId: '123'};
        const inspect = stageGuard(plan);
        const proof = await inspect(post);
        await assert.rejects(inspect(post), /already consumed/);
        await assert.rejects(reviewStage(plan, post, {}, {}), /AssertionError|Expected|maintainer|CI/);
        if (!defaults) await exerciseReadback(t, plan, post, proof);
        assert(Object.isFrozen(proof));
        assert.deepEqual(proof, {
            decision: 'hold', staged: false, publish: false, provenanceVerified: true,
            name, version: '1.0.0', channel: 'latest', revision, runId: '123',
            sha256: approved.sha256, integrity: approved.integrity,
            bodySHA256: hash(post.body), bundleSHA256: hash(JSON.stringify(bundle)),
        });
    }
    const beta = capture(workspace.dir, '1.0.0-beta.0', 'beta');
    const betaPlan = {approved: beta.approved, runId: '123'};
    await exerciseReadback(t, betaPlan, beta.wire(), await stageGuard(betaPlan)(beta.wire()));
    for (const [oid, value] of Object.entries(claims)) {
        claims[oid] = 'wrong';
        await assert.rejects(verifyPublicTransfer(approved, wire(), '123'), /Mismatched Fulcio claim/);
        claims[oid] = value;
    }
    identity.extensions.issuer = 'https://example.invalid';
    await assert.rejects(verifyPublicTransfer(approved, wire(), '123'));
    identity.extensions.issuer = 'https://token.actions.githubusercontent.com';
    identity.subjectAlternativeName = builder + '.other';
    await assert.rejects(verifyPublicTransfer(approved, wire(), '123'));
    for (const cache of caches) assert(!existsSync(cache));
});
