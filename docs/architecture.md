# Architecture

The app is a React single-page app paired with a small API companion that runs on your computer. There's no backend service and no database. The browser holds the session, and GitHub holds the data.

```mermaid
flowchart LR
  subgraph browser["Browser (127.0.0.1)"]
    ui["Pages and components<br/>src/pages, src/components"]
    state["Session, checks, job runner<br/>src/state"]
    client["API client<br/>throttle · pagination · retries<br/>src/api"]
    sw["Service worker<br/>app shell only"]
    ui --> state --> client
  end
  subgraph companion["API companion (Vite plugin, loopback only)"]
    guard["Request guard<br/>origin · route allowlist · limits"]
  end
  client -- "/api/github/* + Bearer token" --> guard
  guard -- "pinned X-GitHub-Api-Version: 2026-03-10" --> gh[("api.github.com")]
```

## Why there's an API companion

GitHub's agent automation endpoints reject browser cross-origin requests: the CORS preflight to `/agents/*` returns `401`. So the browser can't call `api.github.com` directly. Instead, it calls same-origin paths under `/api/github/`, and a companion built into the Vite dev and preview servers forwards them ([`server/githubProxy.ts`](../server/githubProxy.ts)).

The companion is deliberately narrow:

| Guard | Behavior |
| --- | --- |
| Loopback only | The `Host` header must be `127.0.0.1`, `localhost`, or `[::1]`. |
| Same origin only | `Origin`, when present, must match the page's own origin, and `Sec-Fetch-Site`, when present, must be `same-origin`. Requests must also carry the app's `X-Automation-Console` header. |
| Route allowlist | Only the 12 routes in the [API reference](api-reference.md) are forwarded, each with its allowed methods and query parameters. Owner, repository, and automation ID segments are validated by pattern. Anything else is rejected before it leaves your computer. |
| Token format | The `Authorization` header must look like a GitHub token (`Bearer` or `token`). The companion forwards it but never stores or logs it. Only writes are logged, and only their method, path, and status. |
| Limits | Request bodies are capped at 1 MiB, and upstream calls time out after 30 seconds. |
| Redirects | Only `GET` requests follow redirects, at most 3, and only within `api.github.com`, so the token never goes to another host. |
| Pinned version | Every request carries `X-GitHub-Api-Version: 2026-03-10`, `Accept: application/vnd.github+json`, and the app's user agent. |
| Response headers | Only headers the app needs are passed back: pagination (`Link`), rate limits, `Retry-After`, request ID, SSO, OAuth scopes, and accepted permissions. |

## Request pipeline in the browser

[`src/api/client.ts`](../src/api/client.ts) sends every request. [`src/api/github.ts`](../src/api/github.ts) wraps each endpoint in a typed function.

- **Throttle.** Request starts are spaced so the whole app makes at most **12 requests per second**, under GitHub's secondary rate limit.
- **Parallel pagination.** Lists use `per_page=100`. When the first response's `Link` header includes a `last` page, the remaining pages load in parallel: 6 at a time for organization repositories, 4 for automations. Otherwise the client follows `next` links, reusing only their query string, because GitHub can point `next` at an ID-based path.
- **Rate-limit retries.** On a primary or secondary rate limit, the client waits for `Retry-After`, then for `X-RateLimit-Reset`, then backs off exponentially from one minute, for up to 3 retries ([`src/api/retry.ts`](../src/api/retry.ts)).
- **Errors that say what to do.** API errors keep their status, rate-limit details, SSO header, and accepted permissions, so messages can say what to fix ([`src/api/errors.ts`](../src/api/errors.ts)).
- **Cancellation.** Every call accepts an `AbortSignal`, so leaving a screen or pressing Stop cancels pending reads and waits.

## Checks: quick and full

Reviews use [`useRepoCheck`](../src/state/useRepoCheck.ts) in two speeds:

| Check | How | Cost |
| --- | --- | --- |
| Quick | One paginated `GET /agents/automations`, then filtered by organization, name, and type in the browser | 1 request per 100 automations you created |
| Full (optional) | `GET /agents/repos/{owner}/{repo}/automations` for each eligible repository, 8 in flight at once | 1 request per repository: about 6 minutes for 4,000 repositories at 12 per second |

The quick check returns only automations you created. The full check also finds shared automations other people created. In Create, a failed quick check falls back to the full check automatically. In Edit and Delete, a failed quick check offers **Try again** or the full check instead, so a scan of thousands of repositories never starts unprompted. While a full check runs, the quick results stay on screen, and you can stop it at any time.

## Bulk writes: the job runner

[`useJobRunner`](../src/state/useJobRunner.ts) runs Create and Delete as a queue of per-repository tasks:

```mermaid
stateDiagram-v2
  [*] --> running
  running --> paused: Pause (after the current repository)
  paused --> running: Resume
  running --> review: 422, or 403 with missing permissions
  review --> running: Continue with the rest
  review --> stopped: Stop
  running --> stopped: Stop, or 401
  running --> completed: All repositories done
  completed --> [*]
  stopped --> [*]
```

- Tasks run **one at a time, at least 1 second apart**.
- **Stop** cancels waits and pending tasks, but never a write that's already in flight.
- After you continue past a review pause, later rejections in the same run don't pause it again.
- Every task records a result: succeeded, skipped, failed, or uncertain. The results ledger and CSV report come from these records.

Each write task protects itself:

| Task | Before the write | If the outcome is uncertain |
| --- | --- | --- |
| Create ([`src/pages/create/plan.ts`](../src/pages/create/plan.ts)) | Lists the repository's automations again and skips it if a matching name and type now exists | Lists the repository again. It counts as created if the automation is there, and otherwise retries once. |
| Delete ([`src/pages/delete/plan.ts`](../src/pages/delete/plan.ts)) | Gets the automation by ID and skips it if its name or type changed. A `404` means it was already deleted. | Gets it by ID again. It counts as deleted on a `404`, and otherwise retries once. |
| Edit | Sends only the changed fields in one `PATCH` | Shows the error, and you can save again |

An outcome is uncertain when the connection drops or GitHub returns a `5xx` error.

## Session and security

- **Token in memory only.** [`SessionProvider`](../src/state/SessionProvider.tsx) keeps the client, user, organization, and repository list in React state. Nothing about the session is written to storage, so a refresh signs you out.
- **Navigation guard.** While a bulk run is active, the app blocks leaving the page.
- **Content Security Policy.** Production builds inject a strict CSP right after `<meta charset>` ([`server/contentSecurityPolicy.ts`](../server/contentSecurityPolicy.ts)):
  - `default-src 'self'`
  - `script-src` limited to `'self'` and a SHA-256 hash of the inline theme script
  - `connect-src 'self'` and `font-src 'self'`
  - `img-src` adds only GitHub avatars
  - `object-src 'none'` and `form-action 'none'`
- **No referrer.** `referrer` is set to `no-referrer`.
- **Theme only in storage.** The light or dark choice is the only thing saved, in `localStorage`.

## Progressive web app

- `public/manifest.webmanifest` defines the app name, icons, theme colors, and shortcuts for Create, Edit, and Delete. Each shortcut opens `?action=create`, `?action=edit`, or `?action=delete`, and that action starts right after you connect.
- The build generates `sw.js` ([`server/serviceWorker.ts`](../server/serviceWorker.ts)), versioned by a hash of the bundle. It precaches the app shell, fonts, and icons, and loads pages network-first, so the app opens even when the server is down.
- The service worker never intercepts non-`GET` requests, `/api/` paths, requests with an `Authorization` header, or cross-origin requests. GitHub data and tokens are never cached.
- It's registered only in production builds, so it doesn't affect hot reload during development.

## Source layout

| Path | Contents |
| --- | --- |
| `server/` | Vite plugins: the API companion, the CSP injector, and the service worker generator, with tests |
| `src/api/` | HTTP client, typed GitHub endpoint functions, error classes, retry policy, `Link` header parsing, and API types |
| `src/state/` | Session context, quick and full checks, the job runner, theme, and PWA install handling |
| `src/lib/` | Pure logic: drafts and payloads, triggers, tools, models, eligibility, the automation inventory, listbox helpers, and formatting |
| `src/pages/` | Connect, Home, and the Create, Edit, and Delete flows, with each flow's planning logic |
| `src/components/` | UI building blocks (`ui/`), the automation form (`automation/`), the repository picker (`repos/`), and run progress and ledgers (`run/`) |
| `src/styles/` | Theme tokens, Sass mixins, and global styles |
| `public/` | Favicon, PWA manifest, and icons |
| `scripts/` | Icon generator (Node built-ins only) |
| `docs/` | This wiki |
