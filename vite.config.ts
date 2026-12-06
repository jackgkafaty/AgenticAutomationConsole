import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { contentSecurityPolicy, frameProtection } from './server/contentSecurityPolicy.ts';
import { githubApiProxy } from './server/githubProxy.ts';
import { serviceWorker } from './server/serviceWorker.ts';

// Both servers bind to loopback only: the API companion relays user tokens to api.github.com.
export default defineConfig({
  base: './',
  plugins: [react(), frameProtection(), githubApiProxy(), contentSecurityPolicy(), serviceWorker()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  build: { sourcemap: false },
});
