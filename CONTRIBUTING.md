# Contributing

Thanks for helping with the Agentic Automation Console. Bug reports, fixes, and small improvements are welcome. For a new feature or a bigger change, open an issue first, so we can agree on the approach before you put time into it.

Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md). Report security problems privately, as [SECURITY.md](SECURITY.md) explains, never in a public issue.

## Report a bug

[Open an issue](https://github.com/jackgkafaty/AgenticAutomationConsole/issues/new) and include:

- What you did, what you expected, and what happened instead.
- Any message the console showed.
- How you run it (Docker, `npm run dev`, or `npm run prod`), the image tag or commit, and your browser.

Never paste a token. Before you share a screenshot or log, remove anything private, such as organization or repository names you don't want public.

## Set up

You need Node.js 22.12 or later, and a GitHub organization to try your change against. The console works only with live GitHub data, so sign in with your own account or token.

```sh
npm install
npm run dev
```

Open <http://127.0.0.1:5173>. The wiki's [Development](https://github.com/jackgkafaty/AgenticAutomationConsole/wiki/Development) page covers the scripts, tests, project layout, and container image.

## Project rules

The console works on real organizations, so a few rules aren't negotiable:

- **Live GitHub data only.** Don't add mock, sample, or made-up data anywhere, including placeholders, demo pages, and fake servers. Tests cover pure logic and sit next to the code they test.
- **Only what the API documents.** Add an automation setting only if the Agent Automations REST API (version `2026-03-10`) documents it. Settings that exist only in GitHub's web interface stay out.
- **Tokens stay in memory.** Never save or log a token, and never read GitHub CLI credentials.
- **Send GitHub requests through `GitHubClient`.** It keeps the console within GitHub's rate limits. A new endpoint also needs a route in the local server's allowlist and a row on the wiki's API reference page; [Adding a GitHub endpoint](https://github.com/jackgkafaty/AgenticAutomationConsole/wiki/Development#adding-a-github-endpoint) lists the steps.
- **Never write twice.** A bulk write checks each repository again right before writing to it, and never sends a create or a run a second time.
- **Publish only what you have the right to.** This repository is public. Never add GitHub-internal code or artwork, or anything else you can't share.
- **Keep it looking like GitHub.** Use the theme tokens and the shared components in `src/components/ui/`, and check every UI change in the light and dark themes.

The wiki's [conventions](https://github.com/jackgkafaty/AgenticAutomationConsole/wiki/Development#conventions) cover the rest.

## Open a pull request

1. Fork the repository, branch from `main`, and keep the change to one topic.
2. Run the checks:

   ```sh
   npm run lint
   npm test
   npm run build
   ```

3. In the description, say what changed and why. For UI changes, add screenshots in the light and dark themes. If the change affects how the console behaves, say so, so the [wiki](https://github.com/jackgkafaty/AgenticAutomationConsole/wiki) can be updated to match.

By contributing, you agree that your contribution is licensed under the project's [MIT License](LICENSE).
