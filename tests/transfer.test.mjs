import {fixture, entry, pack} from './transfer-fixture.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {gzipSync, gunzipSync} from 'node:zlib';
import {metadata, verifyTransfer} from '../scripts/transfer.mjs';

const name = '@signalsafe/platform-core';
const revision = 'a'.repeat(40);
const readme = '# Example\n©\n';
const url = 'https://registry.npmjs.org/-/stage/package/@signalsafe%2fplatform-core';
const hash = (data, alg = 'sha256', format = 'hex') => createHash(alg).update(data).digest(format);
const serialize = value => Buffer.from(JSON.stringify(value));

test('exact Yarn wire bytes yield immutable hold receipts on every supported channel', () => {
    for (const [suffix, tag] of [['', 'latest'], ['-alpha.0', 'alpha'], ['-beta.4', 'beta'], ['-next.2', 'next'], ['-rc.1', 'next']]) {
        const {approved, request} = fixture('1.2.3' + suffix, tag,
            {publishConfig: {access: 'public', registry: 'https://registry.npmjs.org/'}});
        const receipt = verifyTransfer(approved, request);
        assert(Object.isFrozen(receipt));
        assert.deepEqual(receipt, {
            decision: 'hold', publish: false, staged: false, sha256: approved.sha256, integrity: approved.integrity,
            filesSHA256: hash(JSON.stringify(['package/LICENSE','package/README.md','package/dist/index.js','package/package.json'])),
            method: 'POST', url, repository: undefined, bodyLength: request.body.length, bodySHA256: hash(request.body),
        });
    }
});

test('only a single credential-free exact staging POST is in scope', () => {
    const {approved, request} = fixture();
    const bad = [
        {method: 'PUT'}, {method: 'PUT', url: 'https://registry.npmjs.org/@signalsafe%2fplatform-core'},
        {url: 'https://registry.npmjs.org/@signalsafe%2fplatform-core'}, {url: url + '/approve'},
        {redirect: true}, {retry: 1}, {headers: {}}, {body: request.body.toString()},
        {body: Buffer.alloc(0)}, {body: Buffer.from(new SharedArrayBuffer(1))}, {url: url + '?other'},
        {url: url.replace('https', 'http')}, {url: url + '#'}, {url: url.replaceAll('%2f', '/')},
        {url: url.replace('org', 'org.example')}, {url: url.replace('org', 'org:443')}, {url: url.replace('org', 'org@example.org')},
    ];
    for (const patch of bad) assert.throws(() => verifyTransfer(approved, {...request, ...patch}));
    for (const record of [null, {}, {method: 'POST', url, payload: request.body}, [request, request], Object.create(request),
        {...request, get body() { throw Error('getter must not run'); }}]) {
        assert.throws(() => verifyTransfer(approved, record), /transfer fields/);
    }
});

test('signed selection, digests, version grammar and channel must independently agree', () => {
    const {approved, request} = fixture();
    for (const patch of [
        {sha256: 'b'.repeat(64)}, {integrity: approved.integrity + ' '}, {revision: '0'.repeat(40)}, {revision: 'b'.repeat(40)},
        {channel: 'next'}, {version: '1.0.1'}, {name: name + '/..'}, {name: '@other/platform-core'}, {archive: gzipSync('other')},
        {version: '1.0.0-alpha.01', channel: 'alpha'}, {version: '1.0.0-rc.1', channel: 'rc'}, {version: '01.1.1'},
        {version: '1.2.3+meta'}, {version: '1.2.3\n'}, {access: 'public'}, {revision: undefined},
    ]) assert.throws(() => verifyTransfer({...approved, ...patch}, request));
    for (const patch of [
        {private: true}, {name: '@signalsafe/platform-react'}, {gitHead: revision}, {_id: name}, {dist: {}},
        {publishConfig: {access: 'restricted'}}, {publishConfig: {access: 'public', registry: 'https://example.org/'}},
        {publishConfig: {access: 'public', tag: 'latest'}}, {publishConfig: null},
    ]) {
        const invalid = fixture('1.0.0', 'latest', patch);
        assert.throws(() => verifyTransfer(invalid.approved, invalid.request), /package metadata/);
    }
});

test('no wire normalization, alternate attachments, stale metadata or repacking', () => {
    for (const mutate of [
        ({data}) => { data.name += 'x'; },
        ({data}) => { data._id += 'x'; },
        ({data}) => { data.readme += ' '; },
        ({data}) => { data.access = 'restricted'; },
        ({data}) => { data['dist-tags'].next = '1.0.0'; },
        ({data}) => { data._attachments = {}; },
        ({data, attachment}) => { data._attachments.extra = attachment; },
        ({data, file}) => { data._attachments[file + '.sigstore'] = {}; },
        ({attachment}) => { attachment.data += ' '; },
        ({attachment}) => { attachment.content_type = 'text/plain'; },
        ({attachment}) => { attachment.length += 1; },
        ({attachment, approved}) => { attachment.data = gzipSync(gunzipSync(approved.archive), {level: 0}).toString('base64'); },
        ({published}) => { published.dependencies = {unexpected: '*'}; },
        ({published}) => { published.dist.shasum = '0'.repeat(40); },
        ({published}) => { published.dist.tarball += '?other'; },
        ({published}) => { published.dist.integrity += ' '; },
        ({published}) => { delete published.gitHead; },
        ({published}) => { published.version = '2.0.0'; },
        ({data, published}) => { data.versions['2.0.0'] = published; },
    ]) {
        const state = fixture();
        mutate(state);
        assert.throws(() => verifyTransfer(state.approved, {...state.request, body: serialize(state.data)}), /transfer mismatch/);
    }
    const {approved, request} = fixture();
    const wire = request.body.toString();
    for (const changed of [
        '{"_id":"other",' + wire.slice(1), wire.replace('"data":', '"data":"other","data":'),
        wire.replace('"public"', '"p\\u0075blic"'), wire + '\n', wire + '{}', wire.slice(1), Buffer.from([255]),
    ]) assert.throws(() => verifyTransfer(approved, {...request, body: Buffer.from(changed)}), /transfer mismatch/);
});

test('reject ambiguous or malformed sealed metadata without extracting files', () => {
    const pkg = entry('package/package.json', '{}');
    const doc = entry('package/README.md', readme);
    const hiddenSuffix = entry('package/other\0extra', 'x');
    const corrupt = Buffer.from(pkg);
    corrupt[156] = 50;
    const padding = Buffer.from(pkg);
    padding[1023] = 1;
    for (const archive of [
        pack(pkg), pack(doc), pack(pkg, pkg, doc), pack(pkg, doc, doc), pack(pkg, doc, entry('package/../other', 'bad')),
        pack(pkg, doc, hiddenSuffix), pack(corrupt, doc), pack(padding, doc), pack(pkg, doc, Buffer.alloc(512)), gzipSync(pkg.subarray(0, 513)),
        pack(entry('package/package.json', '{'), doc), pack(entry('package/package.json', '{"a":0,"a":1}'), doc),
        pack(pkg, entry('package/README.md', '')), pack(pkg, entry('package/README.md', [255])),
    ]) assert.throws(() => metadata(archive));
});
