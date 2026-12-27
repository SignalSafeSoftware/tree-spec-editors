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

function capture(directory = workspace.dir) {
    const repository = {type: 'git', url: 'git+' + url + '.git', directory};
    const {approved, data, request} = fixture('1.0.0', 'latest', {repository}, revision, name);
    const statement = {
        _type: 'https://in-toto.io/Statement/v1',
        subject: [{name: 'pkg:npm/%40signalsafe/' + workspace.slug + '@1.0.0', digest: {sha512: hash(approved.archive, 'sha512')}}],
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
                inclusionProof: {checkpoint: {envelope: 'test'}},
            }],
        },
        dsseEnvelope: {
            payload: Buffer.from(JSON.stringify(statement)).toString('base64'),
            payloadType: 'application/vnd.in-toto+json', signatures: [{sig: 'ZA=='}],
        },
    };
    function wire() {
        const encoded = JSON.stringify(bundle);
        data._attachments[name + '-1.0.0.sigstore'] = {
            content_type: mediaType, data: encoded, length: Buffer.byteLength(encoded),
        };
        return {...request, body: Buffer.from(JSON.stringify(data))};
    }
    return {approved, data, bundle, wire};
}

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
        assert(Object.isFrozen(proof));
        assert.deepEqual(proof, {
            decision: 'hold', staged: false, publish: false, provenanceVerified: true,
            name, version: '1.0.0', channel: 'latest', revision, runId: '123',
            sha256: approved.sha256, integrity: approved.integrity,
            bodySHA256: hash(post.body), bundleSHA256: hash(JSON.stringify(bundle)),
        });
    }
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
