// Offline private observation only. No registry credentials, upload or release decision.
import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkDirectory, regularFile, statement } from './tree-spec-editors-evidence.mjs';
import { assemble, keyId, sign, signingInput, verify } from './private-signature.mjs';

const save = (path, data) => writeFileSync(path, data, { mode: 0o600, flag: 'wx' });
const der = key => key.export({ format: 'der', type: 'spki' });

function readKey(path) {
    const bytes = regularFile(path);
    const key = createPublicKey({ key: bytes, type: 'spki', format: 'der' });
    assert(der(key).equals(bytes));
    return key;
}

function check(output, expected, fingerprint) {
    checkDirectory(output, ['observer.der', 'statement.dsse.json']);
    const key = readKey(join(output, 'observer.der'));
    const data = regularFile(join(output, 'statement.dsse.json'));
    const envelope = JSON.parse(data);
    assert(data.equals(Buffer.from(JSON.stringify(envelope))));
    verify(envelope, expected, key, fingerprint);
}

function store(output, expected, publicKey, envelope) {
    const fingerprint = keyId(publicKey);
    mkdirSync(output, { mode: 0o700 });
    save(join(output, 'observer.der'), der(publicKey));
    save(join(output, 'statement.dsse.json'), JSON.stringify(envelope));
    check(output, expected, fingerprint);
    console.log(fingerprint);
}

function run(mode, directory, pin, output, ...args) {
    const expected = statement(directory, pin);
    switch (mode) {
        case 'observe': {
            assert.equal(args.length, 0);
            const { publicKey, privateKey } = generateKeyPairSync('ed25519');
            return store(output, expected, publicKey, sign(expected, privateKey));
        }
        case 'request':
            assert.equal(args.length, 0);
            return save(output, signingInput(expected));
        case 'attach': {
            assert.equal(args.length, 3);
            const [keyFile, fingerprint, signatureFile] = args;
            const key = readKey(keyFile);
            const envelope = assemble(expected, regularFile(signatureFile), key, fingerprint);
            return store(output, expected, key, envelope);
        }
        case 'verify': {
            assert.equal(args.length, 1);
            check(output, expected, args[0]);
            const { context, sonar } = expected.predicate;
            return console.log(JSON.stringify({ verifiedObservation: true, publish: false, revision: context.revision,
                conclusion: context.conclusion, dependencyFindings: sonar.dependencyFindings, files: expected.subject.length }));
        }
        default:
            throw new Error('Unknown observation operation');
    }
}

try {
    run(...process.argv.slice(2));
} catch {
    console.error('Private rehearsal evidence rejected. No release authorized.');
    process.exitCode = 1;
}
