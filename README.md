# Agentic Automation Console

> **Educational content:** This application is provided “as is” for educational purposes. It isn’t an official GitHub application, GitHub doesn’t provide support for it, and you use it at your own risk. For GitHub’s official documentation, pricing and offerings, please visit [GitHub Docs](https://docs.github.com).

A local web app for viewing, creating, editing, running, and deleting GitHub Copilot agent automations across the repositories in an organization. It follows GitHub's own interface (Primer) in light and dark themes, and it's built with React, TypeScript, Vite, and Sass.

- **Login:** **Login with GitHub** shows a code to enter at github.com/login/device, as GitHub CLI does; once you authorize the console, choose one of your organizations. **Login with a token** takes an organization name and a personal access token instead. Either way the token stays in the tab's memory only, and **Switch organization** in the account menu changes organization without logging in again.
- **Overview:** The landing page introduces the app and shows what the token can see: repositories (with loading progress), how many are eligible, and your automations.
- **View automations:** One list of the organization's agent automations from GitHub's automation API: your own in one request, plus shared ones from others when you check every repository. From any row, edit the automation (only changed fields are sent), run it with optional context, or delete it. Select rows to run or delete many at once after a review grouped by name; deleting needs the organization name typed in.
- **Follow a run:** **View run** on a row, or on a run you just started, opens the run as it happens: its state, model, AI credits used, and branch, then a timeline of what Copilot did, step by step, with each command, file, and edit and its output. While the run is going the page follows the newest step, and an automation with a run going shows **Running** in the list. A run's activity comes from the Copilot API and needs a token it accepts, such as the one `gh auth token` prints; with other tokens the page still shows the run's state and links to it on GitHub.
- **Create automation:** Start from **New automation** on the list. Configure an automation once, select repositories 50 at a time or select every eligible repository, review a per-repository plan, then deploy with a live progress bar. The model picker offers the Copilot cloud agent models the organization's model policy enables, and grays out the ones it disables.
- **Markdown prompt editor:** You type the prompt in Markdown and see it styled as GitHub renders it, in place: the marks show only on the lines you're editing, and the text is saved exactly as typed. GitHub's shortcuts work (<kbd>⌘</kbd><kbd>B</kbd>, <kbd>⌘</kbd><kbd>I</kbd>, <kbd>⌘</kbd><kbd>E</kbd>, <kbd>⌘</kbd><kbd>K</kbd>), lists continue on <kbd>Enter</kbd>, and pasting a link over selected text makes it a link.
- **Improve prompt with GitHub Copilot:** The Copilot head at the right of the prompt box, in Create and Edit, asks GitHub Copilot through the [Copilot SDK](https://github.com/microsoft/copilot-sdk) to rewrite the prompt so the cloud agent can follow it reliably, and to suggest the permissions the new prompt needs that the automation doesn’t have yet: the tools for every step, including ones a tool can’t work without, such as pushing the branch a pull request comes from, and letting event-triggered runs change anything in the repository when the prompt reaches beyond the item that started them. You review both before anything changes: replacing the prompt applies the suggestions you keep checked and never removes a permission. Each improvement consumes AI credits from your Copilot plan, and needs a token Copilot accepts: an OAuth token, such as the one `gh auth token` prints, or a fine-grained token owned by your account with the **Copilot Requests** permission. Classic tokens can't use it.
- **Repositories:** In the Agent Automation sidebar. Every repository the token can see, with its visibility, your access, its branch protection (checked for every repository in the background after sign-in), and whether it can hold automations. **Export CSV** downloads the filtered list.

The tab bar shows repository loading, branch protection, and repository-check progress from every page, and the sidebar collapses to an icon rail. An educational-content notice stays at the bottom of every page until you close it, and comes back each time you sign in.

All data comes live from the GitHub REST API (version `2026-03-10`). The agent automation endpoints are in public preview. Prompt improvement and a run's activity use Copilot instead, through the app's local server, and Login with GitHub uses GitHub's device flow for the console's OAuth App.

## Documentation

The [wiki](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki) covers the app in detail:

- [What the app does](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki/What-the-app-does): every screen, flow, and safety check.
- [API reference](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki/API-reference): every GitHub endpoint the app calls, its purpose, the token permission it needs, and a direct link to GitHub's documentation.
- [Architecture](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki/Architecture): the browser app, the local server, rate limiting, and security.
- [User guide](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki/User-guide): tokens, walkthroughs, and troubleshooting.
- [Development](https://github.com/jackgkafaty/AgenticAutomation_CLI/wiki/Development): scripts, tests, conventions, the container image and how it’s published, and adding endpoints.

## Run it with Docker

No Node.js or npm needed: pull the published image and start it. It runs on Windows (Docker Desktop), macOS (Intel and Apple silicon), and Linux.

```sh
docker pull ghcr.io/jackgkafaty/agentic-automation-console:latest
docker run --rm -p 127.0.0.1:4173:4173 ghcr.io/jackgkafaty/agentic-automation-console:latest
```

Open <http://127.0.0.1:4173>, then choose **Login with GitHub** or **Login with a token**. Press <kbd>Ctrl</kbd>+<kbd>C</kbd> to stop it. On Windows, Docker Desktop must run Linux containers, its default. [Container/README.md](Container/README.md) covers running it in the background, using another port, updating, building the image yourself, and how it's published.

## Run it locally

Requires Node.js 22.12 or later.

```sh
npm install
npm run dev
```

Open <http://127.0.0.1:5173>, then choose **Login with GitHub** or **Login with a token**.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the app and its local server with hot reload |
| `npm run local` | Builds for production and serves the build with `vite preview` at <http://127.0.0.1:4173> |
| `npm run prod` | Builds for production and serves it with the container's production server, [`Container/server.mjs`](Container/server.mjs), at <http://127.0.0.1:4173> (needs Node.js 22.18 or later; add `-- --port 8080` for another port) |
| `npm test` | Runs the unit and local server tests |
| `npm run lint` / `npm run typecheck` | Runs ESLint and TypeScript checks |
| `npm run icons` | Regenerates the PWA icons from the brand mark |

If npm 12 refuses tarballs from your registry's storage host with `EALLOWREMOTE`, run `npm install --allow-remote=all` for that install. `npm install` also brings the Copilot SDK's runtime for your platform, about 200 MB, which the local server uses only when you improve a prompt.

## Install it as an app

The production build is a progressive web app. Run `npm run local`, open <http://127.0.0.1:4173>, then choose **Install app** in the header (Chrome or Edge) or **File > Add to Dock** (Safari).

- The installed app opens in its own window, with shortcuts for View automations and Create automation.
- The app has no service worker and caches nothing for offline use, so keep the server running while you use it. A service worker stays registered for its address after the server stops, and would answer for whatever app runs on that port next.
- Earlier builds registered one. Opening a current build unregisters it and deletes its caches.

## Token permissions

Use a token for a user with write access to the target repositories.

- **Fine-grained token (recommended):** Set the resource owner to the organization, give it access to the repositories you manage, and grant **Agent tasks: Read and write**.
- **Classic token:** Grant the `repo` scope.
- If the organization uses SAML single sign-on, authorize the token for it.
- Reading the organization's model policy, which grays out disabled models in the model picker, needs an organization owner's token. Fine-grained tokens also need **Administration: Read and write** under organization permissions; the classic `repo` scope covers it. Otherwise the picker lists every model Copilot cloud agent supports.
- The policy is read once, when the organization loads. The picker offers only models the policy names, and sends each one's name exactly as GitHub's policy gives it.
- When GitHub doesn't return the organization's policy, the picker lists every model the cloud agent supports, and a notice quotes GitHub's answer. GitHub doesn't return it, for example, when the organization's enterprise sets model policy through enterprise teams.

Automations work only in private or internal repositories where Copilot cloud agent and automations are enabled.

## How it talks to GitHub

GitHub's agent automation endpoints reject browser cross-origin requests, so the app calls a small local server (`server/githubProxy.ts`) that the Vite dev and preview servers run, as does the production server behind `npm run prod` and the container:

- It listens on `127.0.0.1` only, and accepts requests only from this app's own page.
- It forwards only an allowlist of routes and query parameters to `https://api.github.com`, with the API version pinned.
- It never stores or logs tokens. The browser keeps the token in memory, so refreshing the page signs you out.

Bulk writes go to up to six repositories at once, within GitHub's limit of 900 REST points a minute (a write costs 5 points, a read 1), and each repository is checked again right before its write so nothing is duplicated. They wait out GitHub’s rate limits for as long as GitHub asks instead of failing repositories, keep the screen awake while they run, and stop for review when GitHub rejects the configuration. Uncertain results are verified with a fresh read before any retry. Runs are never retried, because a retry could start a second run; a dropped connection is reported as unconfirmed.

Reviews are fast even for thousands of repositories. A quick check uses one paginated call to the list of automations you created, instead of one call per repository. An optional full check covers shared automations other people created, checking each repository in parallel at up to 12 requests per second, within GitHub's secondary rate limits.
