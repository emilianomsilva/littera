import { render } from 'solid-js/web';
import App from './App';
import './styles.css';
import 'katex/dist/katex.min.css';
import './markdown-enhance.css';
import './wysiwyg.css';

const root = document.getElementById('root')!;

function showFatal(message: string) {
  const box = document.createElement('div');
  box.style.cssText =
    'padding:24px;font-family:monospace;color:#7f1d1d;background:#fef2f2;white-space:pre-wrap;height:100vh;overflow:auto;';
  box.textContent = message;
  root.replaceChildren(box);
}

window.addEventListener('error', (e) => {
  const message = `[littera] window.onerror: ${e.message} @${e.filename ?? '?'}:${e.lineno ?? '?'}`;
  console.error(message);
  if (!root.querySelector('.app-shell')) {
    showFatal(message);
  }
});
window.addEventListener('unhandledrejection', (e) => {
  const reason = e.reason instanceof Error ? e.reason.stack || e.reason.message : String(e.reason);
  console.error(`[littera] unhandledrejection: ${reason}`);
});

try {
  root.replaceChildren();
  render(() => <App />, root);
} catch (e) {
  const message = `[littera] RENDER FAILED: ${e instanceof Error ? e.stack || e.message : String(e)}`;
  console.error(message);
  showFatal(message);
}
