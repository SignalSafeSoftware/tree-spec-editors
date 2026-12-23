import assert from 'node:assert/strict';
import { createHash, createPublicKey, KeyObject, sign as seal, verify as authenticate } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const payloadType = 'application/vnd.in-toto+json';

function requireKey(key, type) {
    assert(key instanceof KeyObject, 'Expected a Node key');
    assert.equal(key.type, type);
    assert.equal(key.asymmetricKeyType, 'ed25519');
}

export function keyId(publicKey) {
    requireKey(publicKey, 'public');
    return createHash('sha256').update(publicKey.export({format: 'der', type: 'spki'})).digest('hex');
}

function encode(statement) {
    const data = Buffer.from(JSON.stringify(statement));
    assert(isDeepStrictEqual(JSON.parse(data.toString()), statement), 'Statement must be lossless JSON');
    // DSSE pre-authentication encoding counts UTF-8 bytes, including in non-ASCII subjects.
    const prefix = Buffer.from(`DSSEv1 ${Buffer.byteLength(payloadType)} ${payloadType} ${data.length} `);
    return {payload: data.toString('base64'), message: Buffer.concat([prefix, data])};
}

export function signingInput(statement) {
    return encode(statement).message;
}

function envelope(payload, keyid, signature) {
    assert(Buffer.isBuffer(signature) && signature.length === 64, 'Expected a 64-byte Ed25519 signature');
    return {payloadType, payload, signatures: [{keyid, sig: signature.toString('base64')}]};
}

export function sign(statement, privateKey) {
    requireKey(privateKey, 'private');
    const {payload, message} = encode(statement);
    return envelope(payload, keyId(createPublicKey(privateKey)), seal(null, message, privateKey));
}

// Reconstruct the complete envelope from independent evidence and a separately pinned key.
export function verify(candidate, expectedStatement, publicKey, expectedKeyId) {
    assert(keyId(publicKey) === expectedKeyId, 'Untrusted signing key');
    const {payload, message} = encode(expectedStatement);
    const [{sig}] = candidate.signatures;
    assert(typeof sig === 'string' && sig.length === 88, 'Expected a base64 Ed25519 signature');
    const signature = Buffer.from(sig, 'base64');
    assert(isDeepStrictEqual(candidate, envelope(payload, expectedKeyId, signature)), 'Unexpected signature envelope');
    assert(authenticate(null, message, publicKey, signature), 'Invalid signature');
    return true;
}

// Only return an external signature after authenticating the local statement.
export function assemble(statement, rawSignature, publicKey, expectedKeyId) {
    const candidate = envelope(encode(statement).payload, expectedKeyId, rawSignature);
    verify(candidate, statement, publicKey, expectedKeyId);
    return candidate;
}
