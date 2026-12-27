import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, sign} from 'node:crypto';
import {verifyPublished} from '../scripts/registry-evidence.mjs';

const registry = 'https://registry.npmjs.org';
const publishType = 'https://github.com/npm/attestation/tree/main/specs/publish/v0.1';
const buildType = 'https://slsa.dev/provenance/v1';

// Reuse the independently signed-request test boundary. Registry signatures use real ephemeral keys.
export async function exercisePublication(t, plan, request, review, load) {
    const {name, version, channel, integrity, archive} = plan.approved;
    const {publicKey, privateKey} = generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
    const keyId = 'test-only';
    const key = {keyDetails: 'PKIX_ECDSA_P256_SHA_256', validFor: {start: '2025-01-01T00:00:00Z'},
        rawBytes: publicKey.export({type: 'spki', format: 'der'}).toString('base64')};
    const keys = ['npm:signatures', 'npm:attestations'].map(keyUsage => ({keyId, keyUsage, publicKey: key}));
    const signature = sign('sha256', Buffer.from(name + '@' + version + ':' + integrity), privateKey);
    const path = registry + '/' + name.replaceAll('/', '%2f');
    const tarball = registry + '/' + name + '/-/' + name.split('/')[1] + '-' + version + '.tgz';
    const url = registry + '/-/npm/v1/attestations/' + name.replaceAll('/', '%2f') + '@' + version;
    const dist = {integrity, tarball, signatures: [{keyid: keyId, sig: signature.toString('base64')}],
        attestations: {url, provenance: {predicateType: buildType}}};
    const pack = {name, 'dist-tags': {[channel]: version}, time: {[version]: new Date().toISOString()},
        versions: {[version]: {name, version, dist}}};
    const build = JSON.parse(JSON.parse(request.body)._attachments[name + '-' + version + '.sigstore'].data);
    const subject = [{name: 'pkg:npm/' + name.replaceAll('@', '%40') + '@' + version,
        digest: {sha512: createHash('sha512').update(archive).digest('hex')}}];
    const statement = {_type: 'https://in-toto.io/Statement/v0.1', predicateType: publishType,
        subject, predicate: {name, version, registry}};
    const publish = {mediaType: 'application/vnd.dev.sigstore.bundle+json;version=0.2',
        verificationMaterial: {publicKey: {hint: keyId}, tlogEntries: build.verificationMaterial.tlogEntries},
        dsseEnvelope: {payloadType: 'application/vnd.in-toto+json', signatures: [{keyid: keyId, sig: 'ZA=='}],
            payload: Buffer.from(JSON.stringify(statement)).toString('base64')}};
    const attestations = [{predicateType: buildType, bundle: build}, {predicateType: publishType, bundle: publish}];
    let state;
    t.mock.method(load('@sigstore/tuf'), 'initTUF', async () => ({getTarget: async target => {
        assert.equal(target, 'registry.npmjs.org/keys.json');
        return JSON.stringify({keys: state.keys});
    }}));
    t.mock.method(globalThis, 'fetch', async (target, options) => {
        assert.equal(options.redirect, 'error');
        assert.equal(options.credentials, 'omit');
        assert.equal(options.method, 'GET');
        if (target === path) return Response.json(state.pack, {status: state.status});
        if (target === tarball) return new Response(state.bytes);
        assert.equal(target, url);
        return Response.json({attestations: state.attestations});
    });
    const check = (change = () => {}) => {
        state = structuredClone({keys, pack, attestations, bytes: archive, review, status: 200});
        change(state);
        return verifyPublished(plan, request, state.review, review.stageId);
    };
    const result = await check(s => {
        s.review.promote = true;
        s.pack.versions[version].gitHead = plan.approved.revision;
    });
    assert.equal(result.registryVerified, true);
    assert.equal(result.consumerChecksRequired, true);
    assert.equal(result.decision, 'hold');
    assert.equal(result.approval || result.publish || result.adoption, false);
    assert(!Object.hasOwn(result, 'promote'));
    if (channel === 'beta') await assert.rejects(check(s => {s.pack['dist-tags'].latest = version;}), /promotion/);
    assert(Object.isFrozen(result));
    for (const change of [
        s => {s.pack.versions[version].gitHead = 'other';},
        s => {s.attestations[1].bundle.messageSignature = {};},
        s => {s.status = 404;}, s => {s.review.runId = '456';}, s => {s.review.stageId = 'unrelated';},
        s => {s.review.approval = true;}, s => {s.review.publish = true;},
        s => {s.pack['dist-tags'][channel] = 'other';}, s => {s.bytes[0] ^= 1;},
        s => {s.bytes = Buffer.alloc(archive.length + 1);}, s => {s.keys.pop();},
        s => {s.keys[0].publicKey.validFor.end = '2025-01-02';},
        s => {s.attestations[0] = s.attestations[1];},
        s => {s.attestations.pop();}, s => {s.attestations.push(s.attestations[0]);},
        s => {s.attestations[1].bundle.dsseEnvelope.payload = 'e30=';},
        s => {s.attestations[0].bundle.dsseEnvelope.payload = 'e30=';},
        s => {s.pack.versions[version].dist.attestations.url = 'https://example.invalid';},
        s => {s.pack.versions[version].dist.signatures = [];},
        s => {s.pack.versions[version].dist.signatures[0].sig = 'ZA==';},
    ]) await assert.rejects(check(change));
}
