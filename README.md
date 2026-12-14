# Agentic Automation Console

Manage and mass deploy GitHub Copilot agent automations across your organization's repositories.

> [!NOTE]
> This is an independent open-source project. GitHub doesn't make, maintain, or support it. See [Disclaimer and trademarks](#disclaimer-and-trademarks).

![Overview page with buttons to view and create automations, and a summary of the organization's repositories and automations](.github/screenshots/overview.png)

The console runs on your own computer. With it you can:

- See every agent automation in an organization in one list, with how each one's last run went.
- Create an automation once and deploy it to the repositories you pick, or to every eligible one, after reviewing a plan for each repository.
- Edit an automation, or run or delete any number of them at once. Deleting asks you to type the organization name first.
- Follow a run as it happens: each step Copilot takes, with its commands, edits, and output.
- Have GitHub Copilot rewrite a prompt and suggest the permissions it needs. You review both before anything changes.
- Check which repositories can hold automations and how their branches are protected, and export the list to CSV.
- Create and edit the organization's custom properties, and set their values on as many repositories as you select, either on their own or as part of deploying an automation.
- Filter repositories and automations by custom property, and show any property as a column.

Before a bulk change starts, you see what it will do in each repository. When it finishes, you get a result for each one.

## Screenshots

Sign in with GitHub or with a token. Either way, your sign-in stays in the tab's memory and is never saved.

![Sign-in screen with Login with GitHub and Login with a token buttons](.github/screenshots/sign-in.png)

Every automation is in one list, with Edit, Run, and Delete on each row.

![Automations list with five automations, each with Edit, Run, and Delete buttons](.github/screenshots/automations.png)

A run's timeline shows what Copilot did, step by step.

![A completed run: cloning the repository, connecting to MCP servers, the automation's instructions, and Copilot's reply](.github/screenshots/run.png)

GitHub Copilot can improve a prompt right from the automation form.

![The Improve prompt with GitHub Copilot dialog open over the automation form](.github/screenshots/improve-prompt.png)

## Get started

### With Docker

```sh
docker pull ghcr.io/jackgkafaty/agentic-automation-console:latest
docker run --rm -p 127.0.0.1:4173:4173 ghcr.io/jackgkafaty/agentic-automation-console:latest
```

Open <http://127.0.0.1:4173> and sign in. Press <kbd>Ctrl</kbd>+<kbd>C</kbd> to stop it. [Container/README.md](Container/README.md) covers running it in the background, using another port, and updating.

### From source

You need Node.js 22.12 or later.

```sh
npm install
npm run dev
```

Open <http://127.0.0.1:5173> and sign in.

## What you need

- A GitHub organization with Copilot cloud agent and automations enabled. Automations work only in private and internal repositories.
- Write access to the repositories you manage.
- **Login with GitHub**, or a token. A fine-grained token needs **Agent tasks: Read and write** on those repositories, and a classic token needs the `repo` scope. If your organization uses SAML single sign-on, authorize the token for it.
- To change custom properties, an organization owner, or a role that can edit them. **Login with GitHub** asks for the `admin:org` scope this takes. A classic token needs `admin:org` too, and a fine-grained token needs **Custom properties: Admin** under organization permissions.

Following a run's live activity, improving prompts, and reading the organization's model policy each need more. The [user guide](https://github.com/jackgkafaty/AgenticAutomationConsole/wiki/User-guide) explains what.

## Documentation

The [wiki](https://github.com/jackgkafaty/AgenticAutomationConsole/wiki) has the details:

- [User guide](https://github.com/jackgkafaty/AgenticAutomationConsole/wiki/User-guide): tokens, walkthroughs, and troubleshooting.
- [What the app does](https://github.com/jackgkafaty/AgenticAutomationConsole/wiki/What-the-app-does): every screen, flow, and safety check.
- [API reference](https://github.com/jackgkafaty/AgenticAutomationConsole/wiki/API-reference): every GitHub endpoint the console calls, and the permission each one needs.
- [Architecture](https://github.com/jackgkafaty/AgenticAutomationConsole/wiki/Architecture): the browser app, the local server, rate limits, and security.
- [Development](https://github.com/jackgkafaty/AgenticAutomationConsole/wiki/Development): scripts, tests, conventions, and the container image.

## Contributing

Bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and follow the [code of conduct](CODE_OF_CONDUCT.md). Report security problems privately, as [SECURITY.md](SECURITY.md) explains.

## License

[MIT License](LICENSE).

## Disclaimer and trademarks

Agentic Automation Console is an independent open-source project. It follows GitHub's Primer design, so it looks like GitHub, but it isn't affiliated with, endorsed by, or maintained by GitHub, Inc. GitHub doesn't provide support for it. If something goes wrong, [open an issue](https://github.com/jackgkafaty/AgenticAutomationConsole/issues) here.

The console comes "as is", without warranty of any kind, as the [MIT License](LICENSE) says. It makes real changes in your organization. It creates, edits, runs, and deletes automations, and runs and prompt improvements use AI credits. Check what each change will do before you confirm it. You use the console at your own risk.

The agent automation endpoints it calls are in public preview. GitHub can change them, and a change can break the console until it's updated. For GitHub's official documentation, pricing, and offerings, see [GitHub Docs](https://docs.github.com).

GitHub, the GitHub and Octocat logos, GitHub Copilot, and the Copilot logo are trademarks of GitHub, Inc. This project uses them only to refer to GitHub's products, and they remain GitHub's property. The MIT License covers only this project's own code, so it gives you no rights to GitHub's names, logos, or artwork. The Copilot animation and the AI model logos load from GitHub's servers and aren't stored in this repository. The console uses GitHub's open-source [Primer Octicons](https://github.com/primer/octicons) (MIT License) and the [Mona Sans](https://github.com/github/mona-sans) typeface (SIL Open Font License 1.1) under their own licenses. Model names and logos belong to their owners, including Anthropic, Google, Microsoft, OpenAI, and xAI.
