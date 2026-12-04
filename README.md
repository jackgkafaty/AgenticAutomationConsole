# Agentic Automation Console

A local web app for creating, editing, and deleting GitHub Copilot agent automations across the repositories in an organization. It's built with React, TypeScript, Vite, and Sass, and supports light and dark themes.

- **Create:** Configure an automation once, select repositories 50 at a time or select every eligible repository, review a per-repository plan, then deploy with a live progress bar.
- **Edit:** Change one automation in one repository. Only changed fields are sent.
- **Delete:** Remove automations by exact, case-sensitive name and type across selected repositories, after a review and typed confirmation.

All data comes live from the GitHub REST API (version `2026-03-10`). The agent automation endpoints are in public preview.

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

If npm 12 refuses tarballs from your registry's storage host with `EALLOWREMOTE`, run `npm install --allow-remote=all` for that install.

## Token permissions

Use a token for a user with write access to the target repositories.

- **Fine-grained token (recommended):** Set the resource owner to the organization, give it access to the repositories you manage, and grant **Agent tasks: Read and write**.
- **Classic token:** Grant the `repo` scope.
- If the organization uses SAML single sign-on, authorize the token for it.
- Organization owners also see the organization's model policy. Everyone else sees GitHub's published list of Copilot cloud agent models.

Automations work only in private or internal repositories where Copilot cloud agent and automations are enabled.

## How it talks to GitHub

GitHub's agent automation endpoints reject browser cross-origin requests, so the app calls a small API companion served by the Vite dev and preview servers (`server/githubProxy.ts`):

- It listens on `127.0.0.1` only and accepts same-origin requests from this app.
- It forwards only an allowlist of routes and query parameters to `https://api.github.com`, with the API version pinned.
- It never stores or logs tokens. The browser keeps the token in memory, so refreshing the page signs you out.

Bulk writes run one at a time, at least a second apart. They pause for GitHub rate limits and stop for review when GitHub rejects the configuration. Plans are checked again before writing, and uncertain results are verified with a fresh read before any retry.

## GitHub Pages

`npm run build` produces a static site with relative asset paths, ready for GitHub Pages. A static page can't call the agent automation endpoints by itself until GitHub supports cross-origin requests for them, so hosting still needs an API arrangement.
