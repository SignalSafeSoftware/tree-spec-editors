// Ace loads its JSON worker and search extension relative to ace.js on demand.
export const browserAssets = {
    'ace/LICENSE': 'ace-builds/LICENSE',
    ...Object.fromEntries(
        ['ace', 'mode-json', 'ext-searchbox', 'worker-json'].map((name) => [
            `ace/${name}.js`, `ace-builds/src-min-noconflict/${name}.js`,
        ]),
    ),
};
