import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { dispatchInput, privateTransfer, statement } from '../scripts/tree-spec-editors-evidence.mjs';
import { bundle, dispatchFixture, revision, sha } from './dispatch-fixture.mjs';
import { paths, read } from '../scripts/workspaces.mjs';

const first = Object.keys(paths)[0];
const cli = (...args) => execFileSync(process.execPath, ['scripts/private-provenance.mjs', ...args],
    { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, PATH: '' } }).trim();

test('CLI signs the entire family offline, preserving the failed run and withholding publication', t => {
    const { directory, output, seal } = bundle(t);
    const pin = seal();
    const id = cli('observe', directory, pin, output);
    assert.match(id, /^[a-f0-9]{64}$/);
    assert.deepEqual(readdirSync(output).sort(), ['observer.der', 'statement.dsse.json']);
    assert.deepEqual(JSON.parse(cli('verify', directory, pin, output, id)), {
        verifiedObservation: true, publish: false, revision, conclusion: 'failure', dependencyFindings: 1, files: 4,
    });
    assert.throws(() => cli('observe', directory, pin, output));
    assert.throws(() => cli('verify', directory, pin, output, '0'.repeat(64)));
    assert.throws(() => cli('verify', directory, pin, output));
    assert.throws(() => cli('publish', directory, pin, output));
    writeFileSync(join(output, 'extra'), 'unexpected');
    assert.throws(() => cli('verify', directory, pin, output, id));
    assert.throws(() => statement(directory, '0'.repeat(64)), /Untrusted/);
    writeFileSync(join(directory, first + '.zip'), 'replacement');
    assert.throws(() => statement(directory, pin), /Changed GitHub artifact/);
});

test('an offline external signer supplies only the public key and detached signature', t => {
    const { directory, output, seal } = bundle(t);
    const pin = seal();
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const keyFile = output + '.der';
    const request = output + '.pae';
    const signature = output + '.sig';
    const key = publicKey.export({ format: 'der', type: 'spki' });
    writeFileSync(keyFile, key);
    cli('request', directory, pin, request);
    assert.throws(() => cli('request', directory, pin, request));
    writeFileSync(signature, sign(null, readFileSync(request), privateKey));
    assert.throws(() => cli('attach', directory, pin, output, keyFile, '0'.repeat(64), signature));
    assert.equal(cli('attach', directory, pin, output, keyFile, sha(key), signature), sha(key));
    assert.equal(JSON.parse(cli('verify', directory, pin, output, sha(key))).publish, false);
    const link = output + '.link';
    symlinkSync(output, link);
    assert.throws(() => cli('verify', directory, pin, link, sha(key)));
});

test('a matching ZIP digest alone cannot establish the source, run, package or scan', t => {
    const cases = [
        b => { b.context.tree = '0'.repeat(40); },
        b => { b.context.repositoryID = '1'; },
        b => { b.receipt.runAttempt = '2'; },
        b => { b.receipt.publish = true; },
        b => { b.receipt.packages[0].name = '@signalsafe/other'; },
        b => { b.receipt.packages.pop(); },
        b => { b.receipt.packages[0] = b.receipt.packages[1]; },
        b => { b.receipt.packages[0].filename = 'other.tgz'; },
        b => { b.artifacts[first]['revision.txt'] = 'stale'; },
        b => { b.artifacts[first]['run.txt'] = '12/2\n'; },
        b => { b.artifacts[first].SHA256SUMS = 'wrong'; },
        b => { b.artifacts[first].extra = 'unexpected'; },
        b => { b.artifacts[first]['revision.txt'] = null; },
        b => { b.artifacts[first][b.receipt.packages[0].filename] = 'repacked'; },
        b => { b.receipt.packages[0].sha256 = 'changed'; },
        b => { b.receipt.packages[0].integrity = 'changed'; },
        b => { b.scan.dependencyRisks[0].status = 'UNKNOWN'; },
        b => { b.scan.revision = 'stale'; },
        b => { b.scan.measures.sca_count_any_issue = null; },
        b => { b.scan.measures.sca_count_any_issue = '0'; },
    ];
    for (const change of cases) {
        const b = bundle(t);
        change(b);
        const pin = b.seal();
        assert.throws(() => statement(b.directory, pin), String(change));
    }
});

// Platform owns the canonical Yarn parser and signed decision. Exercise this adapter's
// Git, approval and byte bindings with an isolated archive and a test metadata reader.
function archive(_version, _channel, manifest) {
    mkdirSync('package');
    writeFileSync('package/package.json', JSON.stringify(manifest, null, 2));
    const data = execFileSync('/usr/bin/tar', ['-czf', '-', 'package/package.json'], { env: { COPYFILE_DISABLE: '1' } });
    return { approved: { archive: data } };
}

const filesSHA256 = sha(JSON.stringify(['package/package.json']));
function metadata(input) {
    const manifest = JSON.parse(execFileSync('/usr/bin/tar', ['-xzOf', '-', 'package/package.json'], { input }));
    return { manifest, filesSHA256 };
}

const required = ['Required migration checks'];
test('a dispatch binds the selected archive, all siblings and Git inputs without issuing a release', t => {
    const prior = read('packages/core/package.json');
    const b = dispatchFixture(t, required, archive);
    const { directory, seal, policy, approved, manifest, context, hashes, receipt, scan } = b;
    policy.filesSHA256 = filesSHA256;
    policy.contextSHA256 = seal();
    const { evidence, archives } = dispatchInput(directory, policy, metadata);
    // Exercise the host boundary with a recorder. Only the tested bytes may reach either operation.
    const authority = ({ readQualified }) => ({
        issue: (files, request) => [readQualified(), files, request],
        redeem: (proof, files, request) => [proof, files, request],
    });
    const service = privateTransfer(b.directory, { authority, metadata }, { loadPolicy: () => b.policy });
    assert.deepEqual(service.issue('request'), [evidence, archives, 'request']);
    assert.deepEqual(service.redeem('proof', 'request'), ['proof', archives, 'request']);
    const slot = manifest.name.slice('@signalsafe/'.length);
    const [{ name }] = evidence.pkg.files;
    assert.deepEqual(archives, { [name]: approved.archive });
    assert.equal(evidence.pkg.name, manifest.name);
    assert.equal(evidence.pkg.slot, slot);
    assert.deepEqual(evidence, {
        context, yarn: 'yarn@4.19.0', inputs: hashes, scan, coverage: read('sonar-coverage.json'),
        receipt, pkg: evidence.pkg, priorVersion: prior.version, previous: read('docs/release-baseline.json')[slot],
    });
    assert.throws(() => statement(directory, policy.contextSHA256), /Unexpected evidence files/);
    assert.throws(() => dispatchInput(directory, { ...policy, filesSHA256: sha('other') }, metadata), /file list/);
    assert.throws(() => dispatchInput(directory, policy, input =>
        ({ ...metadata(input), manifest: prior })), /manifest differs/);
});

test('push observations cannot masquerade as approvals', t => {
    const b = bundle(t);
    assert.throws(() => dispatchInput(b.directory, { contextSHA256: b.seal() }, metadata), /Unexpected evidence files/);
});

test('reject an unchanged parent version even if the receipt claims it is unpublished', t => {
    const b = dispatchFixture(t, required, archive, read('packages/core/package.json').version);
    const policy = { ...b.policy, contextSHA256: b.seal(), filesSHA256 };
    assert.throws(() => dispatchInput(b.directory, policy, metadata), /version change/);
});

test('reject ambiguous receipts and changes to the authorization, baseline, or selected bytes', async t => {
    const cases = [
        ['duplicate receipt keys', () => value => '{"publish":true,' + JSON.stringify(value).slice(1), /Noncanonical report/],
        ['wrong event', b => { b.context.event = 'push'; }],
        ['failed run', b => { b.context.conclusion = 'failure'; }],
        ['missing job', b => { b.context.approval.jobs.pop(); }, /Incomplete required checks/],
        ['different actor', b => { b.context.approval.actorId = '1'; }, /release owner/],
        ['different label', b => { b.context.approval.pull.labels[0].name = 'release:next'; }, /matching release label/],
        ['different Git inputs', b => { b.policy.inputsSHA256 = sha('other'); }, /Changed build inputs/],
        ['different baseline', b => { b.receipt.packages.find(p => p.name === b.manifest.name).previous = {}; }],
        ['substituted candidate', b => { b.artifacts.candidate[Object.keys(b.artifacts.candidate)[0]] = 'different'; },
            /Candidate differs from tested bytes/],
    ];
    for (const [name, change, reason] of cases) {
        await t.test(name, sub => {
            const b = dispatchFixture(sub, required, archive);
            b.policy.filesSHA256 = filesSHA256;
            b.policy.contextSHA256 = b.seal(change(b));
            assert.throws(() => dispatchInput(b.directory, b.policy, metadata), reason);
        });
    }
});
