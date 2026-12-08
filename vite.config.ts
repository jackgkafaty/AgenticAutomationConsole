import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { agentSessions } from './server/agentSessions.ts';
import { contentSecurityPolicy, securityHeaders } from './server/contentSecurityPolicy.ts';
import { copilotPromptImprover } from './server/copilotPrompt.ts';
import { githubApiProxy } from './server/githubProxy.ts';
import { githubSignIn } from './server/githubSignIn.ts';
import { userAutomations } from './server/userAutomations.ts';

// Both servers bind to loopback only: the API companion relays user tokens to api.github.com.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    securityHeaders(),
    githubApiProxy(),
    githubSignIn(),
    copilotPromptImprover(),
    agentSessions(),
    userAutomations(),
    contentSecurityPolicy(),
  ],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  // One bundle on purpose: a tab left open while the server is updated never asks for a chunk the new build doesn't have.
  build: { sourcemap: false, chunkSizeWarningLimit: 800 },
});
