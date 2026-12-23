import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as seal, verify as authenticate } from 'node:crypto';
import test from 'node:test';
import { assemble, keyId, sign, signingInput, verify } from '../scripts/private-signature.mjs';

const {publicKey, privateKey} = generateKeyPairSync('ed25519');
const pin = createHash('sha256').update(publicKey.export({type: 'spki', format: 'der'})).digest('hex');
const statement = {note: 'é'};
const signed = sign(statement, privateKey);

test('the signed observation interoperates with a fixed byte-counted DSSE frame', () => {
    const frame = Buffer.from('DSSEv1 28 application/vnd.in-toto+json 13 {"note":"é"}');
    assert.deepEqual(signingInput(statement), frame);
    assert.equal(keyId(publicKey), pin);
    assert.equal(signed.signatures[0].keyid, pin);
    assert.equal(signed.payload, Buffer.from('{"note":"é"}').toString('base64'));
    assert(authenticate(null, frame, publicKey, Buffer.from(signed.signatures[0].sig, 'base64')));
    assert(verify(JSON.parse(JSON.stringify(signed)), statement, publicKey, pin));
});

test('only the pinned Ed25519 signing identity and matching key roles are accepted', () => {
    const other = generateKeyPairSync('ed25519');
    const ec = generateKeyPairSync('ec', {namedCurve: 'P-256'});
    assert.throws(() => verify(sign(statement, other.privateKey), statement, other.publicKey, pin), /Untrusted/);
    assert.throws(() => verify(signed, statement, publicKey));
    assert.throws(() => verify(signed, statement, privateKey, pin));
    assert.throws(() => keyId(ec.publicKey));
    assert.throws(() => sign(statement, ec.privateKey));
    assert.throws(() => sign(statement, publicKey));
    assert.throws(() => sign(statement, {type: 'private', asymmetricKeyType: 'ed25519'}));
});

test('rejects changed claims, bad signatures and ambiguous encodings', () => {
    const [entry] = signed.signatures;
    const different = sign({note: 'changed'}, privateKey);
    assert.throws(() => verify(signed, {note: 'changed'}, publicKey, pin));
    assert.throws(() => sign({missing: undefined}, privateKey), /lossless/);
    assert.throws(() => verify({...signed, signatures: different.signatures}, statement, publicKey, pin), /Invalid signature/);
    for (const change of [
        {payloadType: 'application/json'}, {payload: signed.payload + '\n'},
        {issuer: 'unknown'}, {signatures: []}, {signatures: [entry, entry]},
        {signatures: [{...entry, keyid: 'other'}]}, {signatures: [{...entry, authority: 'publish'}]},
        {signatures: [{...entry, sig: null}]}, {signatures: [{...entry, sig: 'AA=='}]},
        {signatures: [{...entry, sig: Buffer.alloc(65).toString('base64')}]},
        {signatures: [{...entry, sig: entry.sig.slice(0, -1) + '\n'}]}
    ]) {
        assert.throws(() => verify({...signed, ...change}, statement, publicKey, pin));
    }
});

test('only assembles raw external signatures for the expected statement and pinned key', () => {
    const signature = seal(null, signingInput(statement), privateKey);
    assert.deepEqual(assemble(statement, signature, publicKey, pin), signed);
    const other = generateKeyPairSync('ed25519');
    assert.throws(() => assemble(statement, signature, other.publicKey, pin), /Untrusted/);
    assert.throws(() => assemble(statement, signature, other.publicKey, keyId(other.publicKey)), /Invalid signature/);
    assert.throws(() => assemble({note: 'changed'}, signature, publicKey, pin), /Invalid signature/);
    for (const raw of [signature.toString('base64'), signature.subarray(1), Buffer.alloc(65)]) {
        assert.throws(() => assemble(statement, raw, publicKey, pin), /64-byte/);
    }
    signature[0] ^= 1;
    assert.throws(() => assemble(statement, signature, publicKey, pin), /Invalid signature/);
});
