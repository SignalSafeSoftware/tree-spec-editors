import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {pilotTransport, requirePilot} from '../scripts/beta-pilot.mjs';
import plugin from '../scripts/pilot-plugin.cjs';

const name = '@signalsafe/tree-spec-editor-theme-bootstrap';
const version = '0.4.0-beta.0';
const approved = {name, version, revision: 'b'.repeat(40), channel: 'beta'};
const plan = {approved, args: ['npm', 'publish', '--staged', '--provenance', '--access', 'public', '--tag', 'beta', '--json']};
const registry = 'https://registry.npmjs.org';
const target = registry + '/-/stage/package/@signalsafe%2ftree-spec-editor-theme-bootstrap';
const exchange = {target: registry + '/-/npm/v1/oidc/token/exchange/package/@signalsafe%2ftree-spec-editor-theme-bootstrap', method: 'POST', body: null};
const request = {target, method: 'POST', body: {example: 'input'}, headers: {authorization: 'Bearer test-only'}};
const stageId = '017823ab-11fa-4128-86aa-587879318aa1';
const verified = ({body}) => ({provenanceVerified: true, bodySHA256: createHash('sha256').update(body).digest('hex')});

function temporary(t) {
    const dir = mkdtempSync(join(tmpdir(), 'pilot-'));
    t.after(() => rmSync(dir, {recursive: true, force: true}));
    return dir;
}

test('requires a fresh, single-run review of the exact beta and no production authority', () => {
    const now = Date.now();
    const inventory = {observer: 'denverprogrammer', observedAt: new Date(now).toISOString()};
    const reservation = {revision: approved.revision, number: '34', inventory,
        tokenBypassDisabled: true, queueEmpty: true, independentReadbackReady: true};
    const check = (review, data = plan, time = now) => requirePilot(data, review, '34', time);
    check(reservation);
    for (const delta of [{number: '35'}, {revision: 'x'}, {tokenBypassDisabled: false},
        {queueEmpty: false}, {independentReadbackReady: false}, {inventory: {...inventory, observer: 'unexpected'}}]) {
        assert.throws(() => check({...reservation, ...delta}));
    }
    for (const delta of [{name: '@signalsafe/tree-spec-editor-core'}, {version: version.split('-')[0]}, {version: version + '.1'}, {channel: 'latest'}]) {
        assert.throws(() => check(reservation, {...plan, approved: {...approved, ...delta}}));
    }
    assert.throws(() => check(reservation, {...plan, args: plan.args.filter(x => x !== '--staged')}));
    for (const time of [now - 1, now + 3600000]) assert.throws(() => check(reservation, plan, time));
});

test('only an exchanged, verified stage request can send bytes once and retain credential-free proof', async t => {
    const noFallback = t.mock.fn();
    const dir = temporary(t);
    const hook = pilotTransport(plan, dir, verified);
    await assert.rejects(hook(noFallback, request)());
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
    mkdirSync(join(dir, 'candidate'));
    writeFileSync(join(dir, 'candidate/signalsafe-tree-spec-editor-theme-bootstrap-0.4.0-beta.0.tgz'), 'untrusted');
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
