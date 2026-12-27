import assert from 'node:assert/strict';
import test from 'node:test';
import { stageGuard } from '../scripts/stage.mjs';
import { fixture } from './transfer-fixture.mjs';

test('a concurrent request cannot reuse a stage attempt while verification is pending', async () => {
    const {approved, request} = fixture();
    const inspect = stageGuard({approved, runId: '123'});
    // The unsigned request will fail. A racing caller must be denied before
    // reading its own request, even before the first rejection is observed.
    const first = inspect(request);
    const second = inspect(null);
    await Promise.all([
        assert.rejects(first, {code: 'ERR_ASSERTION'}),
        assert.rejects(second, /already consumed/),
    ]);
});
