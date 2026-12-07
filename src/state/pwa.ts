import { useSyncExternalStore } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/** Captures the browser's install prompt before React renders, since it can fire as soon as the page loads. */
export function captureInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });
}

// The prefix of the caches the console's earlier service worker created.
const SHELL_CACHE_PREFIX = 'aac-shell-';

async function retire(): Promise<void> {
  const shellCaches = 'caches' in window ? (await caches.keys()).filter((key) => key.startsWith(SHELL_CACHE_PREFIX)) : [];
  // Only a browser where the console's earlier worker ran has its caches, so another app's worker here is left alone.
  if (shellCaches.length === 0) return;
  if ('serviceWorker' in navigator) {
    const scope = new URL('./', window.location.href).href;
    const script = new URL('./sw.js', window.location.href).href;
    const registration = await navigator.serviceWorker.getRegistration(scope);
    const worker = registration?.active ?? registration?.waiting ?? registration?.installing;
    // Once unregistered, it handles no new page loads on this address, whichever app they belong to. A console window
    // still open keeps it until that window closes.
    if (registration && registration.scope === scope && worker?.scriptURL === script) await registration.unregister();
  }
  await Promise.all(shellCaches.map((key) => caches.delete(key)));
}

/**
 * Earlier builds registered a service worker. One on a reusable localhost port keeps answering for whatever app runs
 * there next, so the console registers none and serves none, and removes its own earlier worker and caches when it loads.
 */
export function retireServiceWorker(): void {
  retire().catch(() => undefined);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Exposes the install prompt in browsers that offer one (Chromium-based browsers). */
export function useInstallPrompt() {
  const prompt = useSyncExternalStore(
    subscribe,
    () => deferredPrompt,
    () => null,
  );
  const install = async () => {
    if (!prompt) return;
    deferredPrompt = null;
    notify();
    await prompt.prompt();
    await prompt.userChoice;
  };
  return { canInstall: prompt !== null, install };
}
