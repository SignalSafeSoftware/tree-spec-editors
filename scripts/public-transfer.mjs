import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { successor } from './release-policy.mjs';
import { verifyTransfer } from './transfer.mjs';
import { packages } from './workspaces.mjs';

const repository = 'https://github.com/' + successor.name;
const repositoryId = String(successor.id);
const ownerId = '274973613';
const workflow = '.github/workflows/ci.yml';
const ref = 'refs/heads/main';
const builder = repository + '/' + workflow + '@' + ref;
const mediaType = 'application/vnd.dev.sigstore.bundle.v0.3+json';
const digest = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex');
const encode = data => Buffer.from(JSON.stringify(data));

// Use the separately SHA-512-pinned npm distribution from runner setup.
// Never resolve trust libraries from a candidate's workspace or environment.
export function toolchain() {
    const cli = realpathSync(join(dirname(process.execPath), 'npm'));
    const root = join(dirname(cli), '../package.json');
    assert.equal(cli, join(dirname(root), 'bin/npm-cli.js'));
    const load = createRequire(root);
    assert.equal(load('./package.json').version, '11.21.2');
    for (const [name, version] of Object.entries({bundle: '4.0.0', core: '3.2.1', tuf: '4.0.2', verify: '3.1.1'})) {
        const prefix = join(dirname(root), 'node_modules', '@sigstore', name);
        assert(realpathSync(load.resolve('@sigstore/' + name)).startsWith(prefix + '/'));
        assert.equal(load(join(prefix, 'package.json')).version, version);
    }
    return load;
}

function canonical(bytes) {
    const value = JSON.parse(bytes.toString('utf8'));
    assert(encode(value).equals(bytes), 'Noncanonical signed transfer');
    return value;
}

function inspect(request) {
    assert.equal(Object.getPrototypeOf(request), Object.prototype);
    assert.equal(Reflect.ownKeys(request).length, 3);
    for (const key of ['method', 'url', 'body']) {
        assert(Object.hasOwn(Object.getOwnPropertyDescriptor(request, key), 'value'));
    }
    assert(Buffer.isBuffer(request.body) && request.body.buffer instanceof ArrayBuffer);
    assert(request.body.length <= 32 * 1024 * 1024);
    const body = Buffer.from(request.body);
    const data = canonical(body);
    const files = data._attachments;
    const [archive, proof] = Object.keys(files);
    assert.equal(Object.keys(files).length, 2);
    assert.equal(proof, archive.slice(0, -4) + '.sigstore');
    const attachment = files[proof];
    assert.deepEqual(Object.keys(attachment), ['content_type', 'data', 'length']);
    assert.equal(attachment.content_type, mediaType);
    assert.equal(typeof attachment.data, 'string');
    // Yarn records JavaScript string length. Limit the actual UTF-8 payload independently.
    assert.equal(attachment.length, attachment.data.length, 'Invalid signature length');
    assert(Buffer.byteLength(attachment.data) <= 1024 * 1024, 'Exceeded signature size limit');
    delete files[proof];
    return {data, body, bundleBytes: Buffer.from(attachment.data)};
}

function statement(target, runId, invocationId) {
    assert.equal(typeof runId, 'string');
    assert.match(runId, /^[1-9]\d{0,19}$/);
    const name = 'pkg:npm/%40signalsafe/' + packages.get(target.name).slug + '@' + target.version;
    return {
        _type: 'https://in-toto.io/Statement/v1',
        subject: [{name, digest: {sha512: digest(target.archive, 'sha512')}}],
        predicateType: 'https://slsa.dev/provenance/v1',
        predicate: {
            buildDefinition: {
                buildType: 'https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1',
                externalParameters: {workflow: {ref, repository, path: workflow}},
                internalParameters: {github: {
                    event_name: 'workflow_dispatch', repository_id: repositoryId, repository_owner_id: ownerId,
                }},
                resolvedDependencies: [{uri: 'git+' + repository + '@' + ref, digest: {gitCommit: target.revision}}],
            },
            runDetails: {builder: {id: 'https://github.com/actions/runner/github-hosted'}, metadata: {invocationId}},
        },
    };
}

async function verifiedSigner(bundle) {
    const load = toolchain();
    const {bundleFromJSON, bundleToJSON} = load('@sigstore/bundle');
    const {Verifier, toTrustMaterial, toSignedEntity} = load('@sigstore/verify');
    const material = bundle.verificationMaterial;
    assert.equal(material.tlogEntries.length, 1);
    assert(material.tlogEntries[0].inclusionProof.checkpoint.envelope);
    assert(material.certificate.rawBytes);
    const parsed = bundleFromJSON(bundle);
    const normalized = bundleToJSON(parsed);
    // Preserve the two explicit empty protobuf defaults emitted by some producers.
    if (bundle.dsseEnvelope.signatures[0].keyid === '') normalized.dsseEnvelope.signatures[0].keyid = '';
    if (material.timestampVerificationData?.rfc3161Timestamps?.length === 0) {
        normalized.verificationMaterial.timestampVerificationData.rfc3161Timestamps = [];
    }
    assert(isDeepStrictEqual(normalized, bundle), 'Ambiguous Sigstore encoding');
    const entity = toSignedEntity(parsed);
    const cachePath = mkdtempSync(join(tmpdir(), 'release-tuf-'));
    try {
        const root = await load('@sigstore/tuf').getTrustedRoot({cachePath, forceCache: false});
        const verifier = new Verifier(toTrustMaterial(root), {ctlogThreshold: 1, tlogThreshold: 1, timestampThreshold: 1});
        const {identity} = verifier.verify(entity);
        return {identity, certificate: entity.key.certificate};
    } finally {
        rmSync(cachePath, {recursive: true, force: true});
    }
}

function checkSigner({identity, certificate}, revision, invocation) {
    assert.equal(identity.subjectAlternativeName, builder);
    assert.equal(identity.extensions.issuer, 'https://token.actions.githubusercontent.com');
    // Fulcio builder, source, build config and run claims must match independently of the signed payload.
    const claims = {
        9: builder, 10: revision, 11: 'github-hosted', 12: repository, 13: revision, 14: ref, 15: repositoryId,
        16: 'https://github.com/SignalSafeSoftware', 17: ownerId, 18: builder, 19: revision,
        20: 'workflow_dispatch', 21: invocation, 22: 'public',
    };
    for (const [oid, expected] of Object.entries(claims)) {
        const extension = certificate.extension('1.3.6.1.4.1.57264.1.' + oid);
        assert(extension.valueObj.subs[0].value.equals(Buffer.from(expected)), 'Mismatched Fulcio claim ' + oid);
    }
}

// Validate a single final Yarn POST before transport. No credentials, staging or publication.
export async function verifyPublicTransfer(approved, request, runId) {
    const {data, body, bundleBytes} = inspect(request);
    const checked = verifyTransfer(approved, {url: request.url, method: request.method, body: encode(data)});
    const {name, version, channel, revision} = approved;
    assert(packages.has(name), 'Unexpected workspace');
    assert(isDeepStrictEqual(checked.repository, {
        type: 'git', url: 'git+' + repository + '.git', directory: packages.get(name).dir,
    }), 'Unexpected archive origin');
    await verifyBuild(approved, runId, canonical(bundleBytes));
    return Object.freeze({
        decision: 'hold', staged: false, publish: false, provenanceVerified: true,
        name, version, channel, revision, runId, sha256: checked.sha256, integrity: checked.integrity,
        bodySHA256: digest(body), bundleSHA256: digest(bundleBytes),
    });
}

// The registry may reserialize the outer bundle. Verify the signed statement and identity again.
export async function verifyBuild(approved, runId, bundle) {
    const invocation = repository + '/actions/runs/' + runId + '/attempts/1';
    const {revision} = approved;
    assert.equal(bundle.mediaType, mediaType);
    assert.equal(bundle.dsseEnvelope.payloadType, 'application/vnd.in-toto+json');
    const expected = encode(statement(approved, runId, invocation)).toString('base64');
    assert(bundle.dsseEnvelope.payload === expected, 'Unexpected provenance statement');
    checkSigner(await verifiedSigner(bundle), revision, invocation);
}
