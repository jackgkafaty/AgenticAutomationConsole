# Agentic Automation Console

A local web app for creating, editing, and deleting GitHub Copilot agent automations across the repositories in an organization. It's built with React, TypeScript, Vite, and Sass, and supports light and dark themes.

- **Create:** Configure an automation once, select repositories 50 at a time or select every eligible repository, review a per-repository plan, then deploy with a live progress bar.
- **Edit:** Lists the organization's agent automations from GitHub's automation API (your own in one request, plus shared ones from others when you check every repository), then changes one. Only changed fields are sent.
- **Delete:** Enter an exact, case-sensitive name and type, and the app lists every repository where GitHub's automation API returns that automation. Untick any you want to keep, then confirm by typing the organization name.

All data comes live from the GitHub REST API (version `2026-03-10`). The agent automation endpoints are in public preview.

## Documentation

The [wiki](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki) covers the app in detail:

- [What the app does](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki/What-the-app-does): every screen, flow, and safety check.
- [API reference](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki/API-reference): every GitHub endpoint the app calls, its purpose, the token permission it needs, and a direct link to GitHub's documentation.
- [Architecture](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki/Architecture): the browser app, the local API companion, rate limiting, and security.
- [User guide](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki/User-guide): tokens, walkthroughs, the hosted copy, and troubleshooting.
- [Development](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki/Development): scripts, tests, conventions, deployment, and adding endpoints.

## Run it locally

Requires Node.js 22.12 or later.

```sh
npm install
npm run dev
```

Open <http://127.0.0.1:5173>, enter the organization name or URL, then a token.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the app and API companion with hot reload |
| `npm run local` | Builds for production and serves the build at <http://127.0.0.1:4173> |
| `npm test` | Runs the unit and companion tests |
| `npm run lint` / `npm run typecheck` | Runs ESLint and TypeScript checks |
| `npm run icons` | Regenerates the PWA icons from the brand mark |

If npm 12 refuses tarballs from your registry's storage host with `EALLOWREMOTE`, run `npm install --allow-remote=all` for that install.

## Install it as an app

The production build is a progressive web app. Run `npm run local`, open <http://127.0.0.1:4173>, then choose **Install app** in the header (Chrome or Edge) or **File > Add to Dock** (Safari).

- The installed app opens in its own window, with shortcuts for Create, Edit, and Delete.
- A service worker caches the app shell, so the app opens even when the server is down. Working with GitHub still needs the local companion, so keep `npm run local` running.
- The service worker never intercepts API requests, so tokens and GitHub data are never cached.
- The dev server (`npm run dev`) doesn't register the service worker, so hot reload is unaffected.

## Token permissions

Use a token for a user with write access to the target repositories.

- **Fine-grained token (recommended):** Set the resource owner to the organization, give it access to the repositories you manage, and grant **Agent tasks: Read and write**.
- **Classic token:** Grant the `repo` scope.
- If the organization uses SAML single sign-on, authorize the token for it.
- Organization owners also see the organization's model policy. Everyone else sees GitHub's published list of Copilot cloud agent models.

Automations work only in private or internal repositories where Copilot cloud agent and automations are enabled.

## How it talks to GitHub

GitHub's agent automation endpoints reject browser cross-origin requests, so the app calls a small API companion served by the Vite dev and preview servers (`server/githubProxy.ts`):

- It listens on `127.0.0.1` only. It accepts requests only from this app: its own page, or the hosted copy described under [GitHub Pages](#github-pages).
- It forwards only an allowlist of routes and query parameters to `https://api.github.com`, with the API version pinned.
- It never stores or logs tokens. The browser keeps the token in memory, so refreshing the page signs you out.

Bulk writes run one at a time, at least a second apart, and each repository is checked again right before its write so nothing is duplicated. They pause for GitHub rate limits and stop for review when GitHub rejects the configuration. Uncertain results are verified with a fresh read before any retry.

Reviews are fast even for thousands of repositories. A quick check uses one paginated call to the list of automations you created, instead of one call per repository. An optional full check covers shared automations other people created, checking each repository in parallel at up to 12 requests per second, within GitHub's secondary rate limits.

## GitHub Pages

The app is published at <https://jackgkafaty.github.io/AgenticAutomation_CLI/>. Every push to `main` runs `.github/workflows/deploy-pages.yml`, which tests, builds, and deploys `dist/` with GitHub's Pages actions. The Pages source is **GitHub Actions**.

GitHub's agent automation endpoints reject cross-origin requests from browsers, so the hosted copy can't call them directly. It sends every request through the API companion on your computer instead:

1. Run `npm run local` in the project folder.
2. Open the hosted copy. The connect page checks that the companion answers at `http://127.0.0.1:4173`, and you can change the address there.
3. If your browser asks for permission to access apps on this device, allow it.

The companion accepts cross-origin requests only from the origin in `package.json`'s `homepage`, plus any origins listed in the `AAC_ALLOWED_ORIGINS` environment variable. All its other protections still apply.
