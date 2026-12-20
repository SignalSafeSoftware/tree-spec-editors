// JsonTextEditor accepts a host constructor. This gallery supplies only its read-only code mode.
declare const ace: typeof import('ace-builds');

export class ReadOnlySource {
    private readonly editor;

    constructor(host: HTMLElement, options: { mode: string; onEditable?: () => boolean }) {
        if (options.mode !== 'code' || options.onEditable?.() !== false) {
            throw new Error('The scenario Source viewer requires read-only code mode.');
        }
        this.editor = ace.edit(host, {
            mode: 'ace/mode/json',
            readOnly: true,
            wrap: true,
            textInputAriaLabel: host.ariaLabel ?? 'JSON source',
        });
    }

    getText() {
        return this.editor.getValue();
    }

    setText(text: string) {
        this.editor.setValue(text, -1);
    }

    resize() {
        this.editor.resize();
    }

    destroy() {
        this.editor.destroy();
    }
}
