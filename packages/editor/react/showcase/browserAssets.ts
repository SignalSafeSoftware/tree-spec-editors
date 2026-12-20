// Only the minimalist distribution omits the unused Ajv schema parser and uri-js.
// Ace discovers its JSON worker relative to ace.js.
export const browserAssets = {
    'jsoneditor/jsoneditor-minimalist.min.js': 'jsoneditor/dist/jsoneditor-minimalist.min.js',
    'jsoneditor/jsoneditor.min.css': 'jsoneditor/dist/jsoneditor.min.css',
    'jsoneditor/img/jsoneditor-icons.svg': 'jsoneditor/dist/img/jsoneditor-icons.svg',
    'jsoneditor/LICENSE': 'jsoneditor/LICENSE',
    'ace/LICENSE': 'ace-builds/LICENSE',
    ...Object.fromEntries(
        ['ace', 'mode-json', 'ext-searchbox', 'ext-language_tools', 'worker-json'].map((name) => [
            `ace/${name}.js`, `ace-builds/src-min-noconflict/${name}.js`,
        ]),
    ),
};
