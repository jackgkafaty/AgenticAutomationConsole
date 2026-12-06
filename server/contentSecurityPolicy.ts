import { createHash } from 'node:crypto';
import type { Connect, Plugin } from 'vite';

const INLINE_SCRIPT = /<script\b(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi;
const CHARSET_META = /<meta\s+charset=["']?utf-8["']?\s*\/?>/i;

/** Browsers ignore frame-ancestors in a meta policy, so forbidding framing takes response headers. */
const FRAME_PROTECTION: Readonly<Record<string, string>> = {
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
};

/**
 * Stops other sites from framing the console on the dev and preview servers. A framed console could be dressed up with
 * misleading layers to trick someone signed in into changing automations or bypass lists. Listed before the API
 * companion so its responses carry the headers too.
 */
export function frameProtection(): Plugin {
  const setHeaders: Connect.NextHandleFunction = (_request, response, next) => {
    for (const [name, value] of Object.entries(FRAME_PROTECTION)) response.setHeader(name, value);
    next();
  };
  return {
    name: 'automation-console:frame-protection',
    configureServer(server) {
      server.middlewares.use(setHeaders);
    },
    configurePreviewServer(server) {
      server.middlewares.use(setHeaders);
    },
  };
}

/** Builds the production policy, allowing only the inline scripts present in the final HTML. */
export function buildContentSecurityPolicy(html: string): string {
  const scriptHashes = [...html.matchAll(INLINE_SCRIPT)].map(
    ([, body]) => `'sha256-${createHash('sha256').update(body ?? '').digest('base64')}'`,
  );
  return [
    "default-src 'self'",
    ["script-src 'self'", ...scriptHashes].join(' '),
    "style-src 'self'",
    "img-src 'self' data: https://avatars.githubusercontent.com https://github.com",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
}

/** Adds a Content-Security-Policy meta tag to production builds. Dev mode needs inline HMR scripts. */
export function contentSecurityPolicy(): Plugin {
  return {
    name: 'automation-console:content-security-policy',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const policy = buildContentSecurityPolicy(html).replace(/'/g, '&#39;');
        const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}" />`;
        // Keep the charset declaration first so it stays within the first 1024 bytes the HTML spec requires.
        if (!CHARSET_META.test(html)) throw new Error('index.html must declare <meta charset="UTF-8" />.');
        return html.replace(CHARSET_META, (charset) => `${charset}\n    ${meta}`);
      },
    },
  };
}
