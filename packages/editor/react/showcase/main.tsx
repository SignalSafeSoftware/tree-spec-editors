import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ReadOnlySource } from './readOnlySource';

const root = document.getElementById('root');
if (!root) throw new Error('Missing editor root');
Object.assign(globalThis, { JSONEditor: ReadOnlySource });
createRoot(root).render(<App />);
