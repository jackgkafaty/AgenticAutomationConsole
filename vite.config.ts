import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { contentSecurityPolicy } from './server/contentSecurityPolicy.ts';
import { githubApiProxy, hostedOrigins } from './server/githubProxy.ts';
import { serviceWorker } from './server/serviceWorker.ts';

const { homepage } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { homepage?: string };

// Both servers bind to loopback only: the API companion relays user tokens to api.github.com. The hosted copy at the
// package homepage (GitHub Pages) may call it too, because GitHub's agent automation endpoints reject browser CORS.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    githubApiProxy({ allowedOrigins: hostedOrigins(homepage, process.env.AAC_ALLOWED_ORIGINS) }),
    contentSecurityPolicy(),
    serviceWorker(),
  ],
  // Vite's own CORS handling would answer API preflights before the companion could, so the companion owns CORS.
  server: { host: '127.0.0.1', port: 5173, strictPort: true, cors: false },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true, cors: false },
  build: { sourcemap: false },
});
