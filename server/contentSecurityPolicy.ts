import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Connect, Plugin } from 'vite';

const INLINE_SCRIPT = /<script\b(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi;
const CHARSET_META = /<meta\s+charset=["']?utf-8["']?\s*\/?>/i;

const FRAME_ANCESTORS = "frame-ancestors 'none'";

/**
 * Sends the security policy as response headers on both servers, for every response, the API companion's included.
 * Browsers ignore frame-ancestors in a meta policy, so only a header can stop another site from framing the console and
 * laying misleading controls over it. The preview server sends the production build's whole policy plus
 * frame-ancestors; the dev server, whose hot reload needs inline scripts, sends the anti-framing part. Listed before the
 * API companion so it runs first.
 */
export function securityHeaders(): Plugin {
  const send =
    (headers: Readonly<Record<string, string>>): Connect.NextHandleFunction =>
    (_request, response, next) => {
      for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
      next();
    };
  return {
    name: 'automation-console:security-headers',
    configureServer(server) {
      server.middlewares.use(send({ 'Content-Security-Policy': FRAME_ANCESTORS, 'X-Frame-Options': 'DENY' }));
    },
    configurePreviewServer(server) {
      let policy = FRAME_ANCESTORS;
      try {
        const html = readFileSync(resolve(server.config.root, server.config.build.outDir, 'index.html'), 'utf8');
        policy = `${buildContentSecurityPolicy(html)}; ${FRAME_ANCESTORS}`;
      } catch {
        // Without a build there's no page to serve, so refusing frames is all that's left to do.
      }
      server.middlewares.use(send({ 'Content-Security-Policy': policy, 'X-Frame-Options': 'DENY' }));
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
    "img-src 'self' data: https://avatars.githubusercontent.com https://github.com https://github.githubassets.com",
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
