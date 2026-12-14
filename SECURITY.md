# Security policy

## Report a vulnerability

Please don't report a security problem in a public issue, pull request, or discussion. Report it privately on the repository's **Security** tab with **Report a vulnerability**, or go straight to the [report form](https://github.com/jackgkafaty/AgenticAutomationConsole/security/advisories/new).

Include:

- What the problem is, and what an attacker could do with it.
- Steps to reproduce it, and the image tag or commit you tested.
- A suggested fix, if you have one.

This is a personal open-source project, so there's no bug bounty and no guaranteed response time. Replies go in the private report. Please keep the details private until a fix is released.

## Supported versions

Only the latest version gets security fixes: the `main` branch and the `latest` container image. Check that the problem still happens there before you report it.

## Scope

This policy covers the code in this repository: the browser app, its local server, and the container image.

Problems in GitHub itself, such as its REST API, Copilot, or github.com, are GitHub's to fix. Report those through the [GitHub Bug Bounty program](https://bounty.github.com).

## How the console handles your token

- The token stays in the browser tab's memory. It's never saved to disk or browser storage, and reloading the page signs you out.
- The browser sends it only to the console's local server, which passes it only to GitHub: `api.github.com`, plus the Copilot API for a run's activity and for prompt improvement.
- The local server listens on `127.0.0.1` only, accepts requests only from the console's own page, and forwards only an allowlist of routes. It never stores or logs tokens.

## Keep your setup safe

- **Login with GitHub** asks for the `repo`, `read:org`, and `admin:org` scopes. That's as much access as a classic token with `repo`, plus `admin:org`, which GitHub requires to manage custom properties. For narrower access, use a fine-grained token limited to the repositories you manage, with a short expiry.
- Revoke access you no longer need. Delete old tokens, and remove the console from your GitHub settings under **Applications** > **Authorized OAuth Apps**.
- Keep the console on your own computer. Publish its port on `127.0.0.1` only, as the [Docker command](README.md#with-docker) does, and don't host it on a shared server.
- Update to the latest image or commit regularly.
