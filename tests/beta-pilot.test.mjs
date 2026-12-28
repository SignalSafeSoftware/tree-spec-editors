import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {pilotTransport, requirePilot} from '../scripts/beta-pilot.mjs';
import {packages} from '../scripts/workspaces.mjs';
import plugin from '../scripts/pilot-plugin.cjs';

const name = '@signalsafe/tree-spec-editor';
const version = '0.7.0-beta.0';
const approved = {name, version, revision: 'b'.repeat(40), channel: 'beta'};
const plan = {approved, args: ['npm', 'publish', '--staged', '--provenance', '--access', 'public', '--tag', 'beta', '--json']};
const registry = 'https://registry.npmjs.org';
const target = registry + '/-/stage/package/@signalsafe%2ftree-spec-editor';
const exchange = {target: registry + '/-/npm/v1/oidc/token/exchange/package/@signalsafe%2ftree-spec-editor', method: 'POST', body: null};
const request = {target, method: 'POST', body: {example: 'input'}, headers: {authorization: 'Bearer test-only'}};
const stageId = '017823ab-11fa-4128-86aa-587879318aa1';
const verified = ({body}) => ({provenanceVerified: true, bodySHA256: createHash('sha256').update(body).digest('hex')});

function temporary(t) {
    const dir = mkdtempSync(join(tmpdir(), 'pilot-'));
    t.after(() => rmSync(dir, {recursive: true, force: true}));
    return dir;
}

test('binds staging to a fresh inventory, exact candidate, channel and reserved run', t => {
    const workspace = packages.get(name);
    const original = workspace.pkg;
    t.after(() => {workspace.pkg = original;});
    workspace.pkg = {name, version};
    const now = Date.parse('2026-12-28T00:00:00Z');
    const inventory = {observer: 'denverprogrammer', observedAt: new Date(now).toISOString()};
    const reservation = {revision: approved.revision, number: '34', inventory, candidate: name + '@' + version,
        channel: 'beta', tokenBypassDisabled: true, queueEmpty: true, independentReadbackReady: true};
    const check = (review, data = plan, time = now) => requirePilot(data, review, '34', time);
    assert.equal(check(reservation), packages.get(name).dir);
    for (const delta of [{number: '35'}, {revision: 'x'}, {candidate: 'other'}, {channel: 'latest'},
        {tokenBypassDisabled: false}, {queueEmpty: false}, {independentReadbackReady: false},
        {inventory: {...inventory, observer: 'unexpected'}}]) {
        assert.throws(() => check({...reservation, ...delta}));
    }
    for (const delta of [{name: '@signalsafe/foreign'}, {version: '9.9.9'}, {channel: 'latest'}]) {
        assert.throws(() => check(reservation, {...plan, approved: {...approved, ...delta}}));
    }
    assert.throws(() => check(reservation, {...plan, args: plan.args.filter(x => x !== '--staged')}));
    for (const time of [now - 1, now + 3600000]) assert.throws(() => check(reservation, plan, time));
    assert.throws(() => check(reservation, plan, Date.parse('2027-01-02T00:00:00Z')), /Backport/);
});

test('stable staging needs the exact enabled revision and stable dependencies for every workspace', t => {
    const now = Date.parse('2026-12-28T00:00:00Z');
    const inventory = {observer: 'denverprogrammer', observedAt: new Date(now).toISOString()};
    for (const [id, workspace] of packages) {
        const original = workspace.pkg;
        t.after(() => {workspace.pkg = original;});
        workspace.pkg = {name: id, version: '1.0.0', dependencies: {example: '^1.0.0 || ^2.0.0', peer: '>=2.10.10 <3'}};
        const stable = {approved: {...approved, name: id, version: '1.0.0', channel: 'latest'},
            args: plan.args.with(-2, 'latest')};
        const review = {candidate: id + '@1.0.0', channel: 'latest', revision: approved.revision, number: '42',
            inventory, tokenBypassDisabled: true, queueEmpty: true, independentReadbackReady: true};
        const check = sha => requirePilot(stable, review, '42', now, sha);
        assert.equal(check(approved.revision), workspace.dir);
        workspace.pkg.optionalDependencies = {other: 'file:../local'};
        assert.throws(() => check(approved.revision), /non-stable/);
        delete workspace.pkg.optionalDependencies;
        for (const sha of [undefined, '', 'a'.repeat(40)]) assert.throws(() => check(sha), /paused/);
        for (const range of ['0.5.0-beta.0', '^0.4.0 || 0.5.0-beta.0', 'workspace:*', 'file:../lib', 'latest', '1 || ', '^1 || || ^2', '1.00.1']) {
            workspace.pkg.peerDependencies = {example: range};
            assert.throws(() => check(approved.revision), /non-stable/);
        }
    }
});

test('only an exchanged, verified stage request can send bytes once and retain credential-free proof', async t => {
    const noFallback = t.mock.fn();
    const dir = temporary(t);
    const hook = pilotTransport(plan, dir, verified);
    await assert.rejects(hook(noFallback, request)());
    await assert.rejects(hook(noFallback, {...exchange, target: exchange.target + '-other'})());
    await assert.rejects(hook(noFallback, {...exchange, target: exchange.target + '-other'})());
    await hook(() => true, exchange)();
    await assert.rejects(hook(noFallback, exchange)());
    await assert.rejects(hook(noFallback, {...request, target: target + '-other'})());
    await assert.rejects(hook(noFallback, {...request, method: 'PUT'})());
    await assert.rejects(hook(noFallback, {...request, target: registry + '/-/stage/approve'})());
    const http = t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, target);
        assert.equal(options.redirect, 'error');
        assert.equal(options.method, 'POST');
        assert.equal(options.headers.authorization, request.headers.authorization);
        assert.equal(options.body.toString(), JSON.stringify(request.body));
        return Response.json({stageId}, {status: 201});
    });
    await assert.rejects(hook(noFallback, {...request, target: target + '-other'})());
    const send = hook(noFallback, request);
    const first = send();
    await assert.rejects(send());
    assert.deepEqual(await first, {body: {stageId}});
    assert.equal(noFallback.mock.callCount(), 0);
    assert.equal(http.mock.callCount(), 1);
    const bytes = readFileSync(join(dir, 'request.json'));
    assert.deepEqual(JSON.parse(bytes), request.body);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'proof.json'))), verified({body: bytes}));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'stage.json'))), {stageId});
});

test('refuses unverified requests and never retries ambiguous outcomes', async t => {
    const noFallback = t.mock.fn();
    const http = t.mock.method(globalThis, 'fetch', async () => Response.json({}, {status: 201}));
    for (const [proof, headers] of [
        [() => ({}), request.headers],
        [() => ({provenanceVerified: true, bodySHA256: 'wrong'}), request.headers],
        [verified, {}], [verified, {authorization: 'Basic denied'}], [verified, request.headers],
    ]) {
        const hook = pilotTransport(plan, temporary(t), proof);
        await hook(() => true, exchange)();
        const send = hook(noFallback, {...request, headers});
        await assert.rejects(send());
        await assert.rejects(send());
    }
    assert.equal(noFallback.mock.callCount(), 0);
    assert.equal(http.mock.callCount(), 1);
});

test('the pinned Yarn plugin shares its guard across calls and blocks unsigned traffic', async t => {
    const noFallback = t.mock.fn();
    const dir = temporary(t);
    const env = process.env;
    const cwd = process.cwd();
    t.after(() => {process.env = env;});
    process.env = {...env, GITHUB_WORKSPACE: cwd, RUNNER_TEMP: dir, ACTIONS_ID_TOKEN_REQUEST_URL: 'https://issuer.invalid/oidc'};
    writeFileSync(join(dir, 'pilot-plan.json'), JSON.stringify(plan));
    writeFileSync(join(dir, 'stage-archive.tgz'), 'untrusted');
    const wrap = plugin.factory().hooks.wrapNetworkRequest;
    await (await wrap(() => true, {method: 'GET', target: process.env.ACTIONS_ID_TOKEN_REQUEST_URL}))();
    await assert.rejects((await wrap(noFallback, {method: 'GET', target: 'https://unexpected.invalid'}))());
    await (await wrap(() => true, exchange))();
    const send = await wrap(noFallback, request);
    await assert.rejects(send());
    await assert.rejects(send(), /Unauthorized/);
    assert.equal(noFallback.mock.callCount(), 0);
    assert.equal(process.cwd(), cwd);
});
