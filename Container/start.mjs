// Starts the app's own `vite preview` server for the container: the same build and config, listening on every interface
// so Docker can publish it. Node runs as PID 1 in a container, and PID 1 ignores Ctrl+C (SIGINT) unless something
// handles it, so this passes Ctrl+C and `docker stop` (SIGTERM) on to the server and exits when the server does.
import { spawn } from 'node:child_process';

const server = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'preview', '--host', '0.0.0.0', '--port', '4173', '--strictPort'],
  { stdio: 'inherit' },
);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.kill(signal));
}

server.on('exit', (code, signal) => {
  process.exit(code ?? (signal === 'SIGINT' ? 130 : 143));
});
