// Loaded only by the pinned Yarn binary in the isolated staging process.
module.exports = {
    name: '@signalsafe/tree-spec-editors-pilot',
    factory() {
        let hook;
        return {hooks: {wrapNetworkRequest: async (next, info) => {
            hook ??= loadPilot();
            return (await hook)(next, info);
        }}};
    },
};

async function loadPilot() {
    const fs = require('node:fs');
    const {join} = require('node:path');
    const {pathToFileURL} = require('node:url');
    const {GITHUB_WORKSPACE: root, RUNNER_TEMP: temp} = process.env;
    const previous = process.cwd();
    process.chdir(root);
    try {
        const {pilotTransport} = await import(pathToFileURL(join(root, 'scripts/beta-pilot.mjs')).href);
        const plan = JSON.parse(fs.readFileSync(join(temp, 'pilot-plan.json')));
        plan.approved.archive = fs.readFileSync(join(temp, 'candidate/signalsafe-tree-spec-editor-theme-bootstrap-0.4.0-beta.0.tgz'));
        return pilotTransport(plan, join(temp, 'stage-proof'));
    } finally {
        process.chdir(previous);
    }
}
