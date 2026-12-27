// Read-only evidence for a separately approved release. Never promote, install or grant access here.
import assert from 'node:assert/strict';
import {createHash, createPublicKey, verify} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {toolchain, verifyBuild} from './public-transfer.mjs';
import {stageGuard} from './stage.mjs';

assert(!import.meta.main, 'Use verifyPublished with retained evidence from an independent review');

const registry = 'https://registry.npmjs.org';
const buildType = 'https://slsa.dev/provenance/v1';
const publishType = 'https://github.com/npm/attestation/tree/main/specs/publish/v0.1';

async function read(url, limit) {
    const response = await fetch(url, {
        method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(30000),
    });
    assert.equal(response.status, 200, 'Missing public npm evidence');
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
        length += chunk.length;
        assert(length <= limit, 'Oversized registry response');
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

function parse(bytes) {
    const value = JSON.parse(bytes);
    assert(Buffer.from(JSON.stringify(value)).equals(bytes), 'Ambiguous registry JSON');
    return value;
}

function registryKey(keys, id, usage) {
    const matching = keys.filter(k => k.keyId === id && k.keyUsage === usage);
    assert.equal(matching.length, 1, 'Unknown or ambiguous registry signing key');
    const {rawBytes, keyDetails, validFor} = matching[0].publicKey;
    assert.equal(keyDetails, 'PKIX_ECDSA_P256_SHA_256');
    const start = Date.parse(validFor.start);
    const end = validFor.end === undefined ? Infinity : Date.parse(validFor.end);
    const publicKey = createPublicKey({key: Buffer.from(rawBytes, 'base64'), format: 'der', type: 'spki'});
    return {publicKey, validFor: date => date >= start && date < end};
}

function checkSignatures(keys, signatures, {name, version, integrity}, published) {
    assert(Array.isArray(signatures) && signatures.length > 0, 'Missing registry signatures');
    assert(published <= Date.now(), 'Invalid publication time');
    const message = Buffer.from(name + '@' + version + ':' + integrity);
    for (const {keyid, sig} of signatures) {
        const key = registryKey(keys, keyid, 'npm:signatures');
        assert(key.validFor(published), 'Registry key outside its validity period');
        const signature = Buffer.from(sig, 'base64');
        assert.equal(signature.toString('base64'), sig);
        assert(verify('sha256', message, key.publicKey, signature), 'Invalid registry signature');
    }
}

async function checkPublish(load, cachePath, keys, bundle, {name, version, archive}) {
    const {dsseEnvelope, verificationMaterial} = bundle;
    assert.equal(dsseEnvelope.payloadType, 'application/vnd.in-toto+json');
    assert.equal(dsseEnvelope.signatures.length, 1);
    const id = dsseEnvelope.signatures[0].keyid;
    assert.equal(verificationMaterial.publicKey.hint, id);
    const key = registryKey(keys, id, 'npm:attestations');
    const {Verifier, toTrustMaterial, toSignedEntity} = load('@sigstore/verify');
    assert(!Object.hasOwn(bundle, 'messageSignature'), 'Ambiguous publish attestation');
    const parsed = load('@sigstore/bundle').bundleFromJSON(bundle);
    assert.equal(parsed.content.$case, 'dsseEnvelope');
    const entity = toSignedEntity(parsed);
    assert.equal(entity.key.$case, 'public-key');
    const root = await load('@sigstore/tuf').getTrustedRoot({cachePath, forceCache: false});
    new Verifier(toTrustMaterial(root, () => key), {tlogThreshold: 1, timestampThreshold: 1}).verify(entity);
    const sha512 = createHash('sha512').update(archive).digest('hex');
    const subject = {name: 'pkg:npm/' + name.replaceAll('@', '%40') + '@' + version, digest: {sha512}};
    const payload = Buffer.from(dsseEnvelope.payload, 'base64');
    assert.equal(payload.toString('base64'), dsseEnvelope.payload);
    assert.deepEqual(parse(payload), {
        _type: 'https://in-toto.io/Statement/v0.1', subject: [subject],
        predicateType: publishType, predicate: {name, version, registry},
    });
}

async function registryEvidence(target) {
    const {name, version, channel, archive, integrity} = target;
    const path = name.replaceAll('/', '%2f');
    const pack = parse(await read(registry + '/' + path, 16 * 1024 * 1024));
    assert.equal(pack.name, name);
    assert.equal(pack['dist-tags'][channel], version, 'Wrong public tag');
    assert(channel === 'latest' || pack['dist-tags'].latest !== version, 'Unexpected prerelease promotion');
    const manifest = pack.versions[version];
    assert.equal(manifest.name, name);
    assert.equal(manifest.version, version);
    if (Object.hasOwn(manifest, 'gitHead')) assert.equal(manifest.gitHead, target.revision);
    const {dist} = manifest;
    assert.equal(dist.integrity, integrity);
    const tarball = registry + '/' + name + '/-/' + name.split('/')[1] + '-' + version + '.tgz';
    const url = registry + '/-/npm/v1/attestations/' + path + '@' + version;
    assert.equal(dist.tarball, tarball);
    assert.equal(dist.attestations?.url, url, 'Missing or unexpected attestation endpoint');
    assert.equal(dist.attestations.provenance.predicateType, buildType);
    assert((await read(tarball, archive.length)).equals(archive), 'Published bytes differ');
    const {attestations} = parse(await read(url, 4 * 1024 * 1024));
    assert.equal(attestations.length, 2);
    assert.deepEqual(new Set(attestations.map(a => a.predicateType)), new Set([publishType, buildType]));
    const load = toolchain();
    const cachePath = mkdtempSync(join(tmpdir(), 'npm-release-'));
    try {
        const tuf = await load('@sigstore/tuf').initTUF({cachePath, forceCache: false});
        const {keys} = JSON.parse(await tuf.getTarget('registry.npmjs.org/keys.json'));
        checkSignatures(keys, dist.signatures, target, Date.parse(pack.time[version]));
        await checkPublish(load, cachePath, keys, attestations.find(a => a.predicateType === publishType).bundle, target);
        return attestations.find(a => a.predicateType === buildType).bundle;
    } finally {
        rmSync(cachePath, {recursive: true, force: true});
    }
}

// Use the retained review from trusted storage, independently pinned to the approved stage.
// Success still requires clean installed-consumer tests before adoption.
export async function verifyPublished(plan, request, review, stageId) {
    const target = {...plan.approved, archive: Buffer.from(plan.approved.archive)};
    const {runId} = plan;
    const prior = structuredClone(review);
    const proof = await stageGuard({approved: target, runId})(request);
    assert.match(stageId, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
    assert.equal(prior.stageId, stageId);
    assert(['unavailable', 'matched'].includes(prior.registryBundle));
    assert(prior.postPublicationRequired === true && prior.approval === false && prior.publish === false);
    for (const field of ['decision', 'name', 'version', 'channel', 'integrity', 'sha256', 'revision',
        'runId', 'bodySHA256', 'bundleSHA256']) assert.equal(prior[field], proof[field]);
    const build = await registryEvidence(target);
    await verifyBuild(target, runId, build);
    return Object.freeze({...proof, stageId, registryBundle: prior.registryBundle, approval: false,
        registryVerified: true, adoption: false, consumerChecksRequired: true});
}
