import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { captureInstallPrompt, retireServiceWorker } from './state/pwa';
import '@fontsource-variable/mona-sans';
import './styles/global.scss';

const root = document.getElementById('root');
if (!root) throw new Error('The #root element is missing from index.html.');

// The servers forbid framing. Should a browser ignore that, the console still refuses to run inside another page,
// where misleading layers could be laid over its controls.
if (window.top !== window.self) {
  root.textContent = 'The Agentic Automation Console only runs in its own window. Open it directly.';
} else {
  captureInstallPrompt();
  retireServiceWorker();
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
