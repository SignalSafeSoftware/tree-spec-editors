import { describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ render: vi.fn(), create: vi.fn() }));
vi.mock('react-dom/client', () => ({ createRoot: state.create }));
vi.mock('./App', () => ({ App: () => null }));
import configuration from './vite.config';
import { ReadOnlySource } from './readOnlySource';
describe('gallery entry and production configuration', () => {
    it('keeps relative built assets and a deduplicated React host', () => {
        expect(configuration.base).toBe('./');
        expect(configuration.resolve?.dedupe).toEqual(['react', 'react-dom']);
        expect(configuration.build?.outDir).toBe('dist');
    });
    it('mounts at the host root and rejects a missing root', async () => {
        const element = {};
        vi.stubGlobal('document', { getElementById: () => element });
        state.create.mockReturnValue({ render: state.render });
        vi.stubGlobal('JSONEditor', undefined);
        await import('./main');
        expect(Reflect.get(globalThis, 'JSONEditor')).toBe(ReadOnlySource);
        expect(state.create).toHaveBeenCalledWith(element);
        expect(state.render).toHaveBeenCalledOnce();
        vi.resetModules();
        vi.stubGlobal('document', { getElementById: () => null });
        await expect(import('./main')).rejects.toThrow('Missing editor root');
        vi.unstubAllGlobals();
    });
});

describe('read-only scenario Source', () => {
    it('passes raw JSON, resize and cleanup through to the same Ace instance', () => {
        const viewer = { setValue: vi.fn(), getValue: vi.fn(), resize: vi.fn(), destroy: vi.fn() };
        const edit = vi.fn(() => viewer);
        vi.stubGlobal('ace', { edit });
        const host = { ariaLabel: 'Scenario JSON' } as HTMLElement;
        const source = new ReadOnlySource(host, { mode: 'code', onEditable: () => false });
        expect(edit).toHaveBeenCalledWith(host, {
            mode: 'ace/mode/json', readOnly: true, wrap: true, textInputAriaLabel: host.ariaLabel,
        });
        const text = '[ 1, 2 ]';
        source.setText(text);
        expect(viewer.setValue).toHaveBeenCalledWith(text, -1);
        viewer.getValue.mockReturnValue(text);
        expect(source.getText()).toBe(text);
        source.resize();
        expect(viewer.resize).toHaveBeenCalledOnce();
        source.destroy();
        expect(viewer.destroy).toHaveBeenCalledOnce();
        const unnamed = new ReadOnlySource({} as HTMLElement, { mode: 'code', onEditable: () => false });
        expect(edit).toHaveBeenLastCalledWith({}, expect.objectContaining({ textInputAriaLabel: 'JSON source' }));
        unnamed.destroy();
    });

    it('leaves editable and non-code modes to the host fallback', () => {
        for (const options of [
            { mode: 'code' },
            { mode: 'code', onEditable: () => true },
            { mode: 'view', onEditable: () => false },
        ]) {
            expect(() => new ReadOnlySource({} as HTMLElement, options)).toThrow('read-only code mode');
        }
    });
});
