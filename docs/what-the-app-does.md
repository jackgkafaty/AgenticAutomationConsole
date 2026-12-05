# What the app does

The Agentic Automation Console manages [GitHub Copilot agent automations](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10) across an organization. An agent automation tells Copilot cloud agent what to do (the prompt), when to do it (triggers such as a schedule, a new issue, or a failed workflow run), and how (model, reasoning effort, tools, and permissions). GitHub's UI manages automations one repository at a time. This app manages them across hundreds or thousands of repositories, and shows the effect of every change before it's made.

Every value on screen comes live from the GitHub REST API. The app never shows sample or cached data. [API reference](api-reference.md) lists every call it makes.

## The screens

```mermaid
flowchart TD
  connect["Connect<br/>organization, then token"] --> home{"Home: All actions"}
  home --> create["Create automation<br/>Configure → Repositories → Review → Deploy"]
  home --> edit["Edit automation<br/>Automation → Edit → Review"]
  home --> delete["Delete automation<br/>Automation → Matches → Delete"]
```

### Connect

1. **Organization.** Enter the organization's name or paste its GitHub URL, such as `octo-org` or `https://github.com/octo-org`.
2. **Token.** Paste a fine-grained or classic personal access token. The app checks it right away:
   - [Get the authenticated user](https://docs.github.com/en/enterprise-cloud@latest/rest/users/users?apiVersion=2026-03-10#get-the-authenticated-user) confirms the token works and who it belongs to.
   - [Get an organization](https://docs.github.com/en/enterprise-cloud@latest/rest/orgs/orgs?apiVersion=2026-03-10#get-an-organization) confirms the token can see the organization.

The token stays in the page's memory and is never saved, so refreshing the page or choosing **Sign out** signs you out. Once you're connected, the app loads every repository in the organization in the background, fetching pages in parallel.

### Home

The home page shows three actions: **Create automation**, **Edit automation**, and **Delete automation**. The header shows the organization, who you're signed in as, a theme toggle, and **Install app** when the browser supports installing it.

### Create automation (mass deployment)

| Step | What happens |
| --- | --- |
| **1. Configure** | Fill in one sectioned form. Triggers and tools come from one repository you choose under **Load options from**, because GitHub reports them per repository. |
| **2. Repositories** | Pick target repositories from the full organization list, 50 per page. Search and filter by eligibility, or select every eligible repository at once. |
| **3. Review** | A quick check finds repositories that already have an automation with this name and type, using one paginated call. Each repository is marked **Will create**, **Already exists**, or **Blocked**. **Check every repository now** also finds shared automations other people created. You can preview the prompt and the exact request body. |
| **4. Deploy** | Writes run one repository at a time, with a live progress bar and a per-repository results ledger. You can pause, resume, or stop, and download a CSV report when it's done. |

The Configure form has five sections:

| Section | Fields |
| --- | --- |
| **Basics** | Name, type, and an **Enabled** switch. **Shared** automations belong to the repository, run as Copilot, and are billed to the organization. **Personal** automations are visible only to you, run as you, and are billed to you. |
| **Triggers** | Add any trigger GitHub lists for the repository, grouped as Schedule, Issues, Pull requests, Discussions, GitHub Actions, Security alerts, Other automations, and Other. Each trigger shows its own filter fields, such as labels, paths, or a search query. Triggers that support it also set **Run permissions**: whether tools can change only the item that started the run or anything in the repository, and whether events Copilot itself creates also start runs. |
| **Prompt** | A Markdown editor with a live preview. |
| **Model** | Choose a model, or **Auto** to let GitHub pick. If the token can read the organization's model policy, the list shows only the models it enables. Otherwise it shows GitHub's published Copilot cloud agent models. **Reasoning effort** offers only the levels the chosen model supports. |
| **Permissions** | Pick the tools the automation can use, with **Select all read-only** as a shortcut. Also set who can start event-triggered runs (follow the organization or repository policy, only people with write access, or anyone the policy allows) and whether **Continuous history** is on. |

### Edit automation

| Step | What happens |
| --- | --- |
| **1. Automation** | The page opens on a list of agent automations GitHub returns for the organization, so only repositories that actually have one appear. Filter by automation or repository name, or by type (Shared or Personal). Each row shows the repository, trigger count, model, and last update. **Check every repository** adds shared automations other people created. |
| **2. Edit** | The same sectioned form as Create, filled in with the automation's current configuration, including its prompt. The type can't be changed after creation. |
| **3. Review** | A before-and-after table of every changed field, and the exact `PATCH` request. Only changed fields are sent. |

### Delete automation

| Step | What happens |
| --- | --- |
| **1. Automation** | Enter the exact, case-sensitive name and choose the type. Suggestions show the automations you created in the organization, with how many repositories each is in. Click one to fill in the name and type. |
| **2. Matches** | GitHub returns every repository that has the automation, and only those repositories are listed, all selected. Untick any you want to keep. For shared automations, **Check every repository** adds ones other people created. Confirm by typing the organization name. |
| **3. Delete** | Deletions run one repository at a time, with the same progress, pause, stop, and report controls as Deploy. |

Repositories with more than one automation of that name are listed but skipped, so nothing ambiguous is deleted.

## Which repositories are eligible

A repository can host an automation only if all of these are true. Repositories that fail a rule stay visible, with the reason, but can't be selected.

| Rule | Reason shown |
| --- | --- |
| Not archived | Archived (read-only) |
| Not disabled | Disabled |
| Private or internal | Public — automations need a private or internal repository |
| You have write, maintain, or admin access | You don’t have write access |

Automations also need Copilot cloud agent and automations enabled for the repository. GitHub reports those problems when the app tries to write.

## Safety built into every write

- **Preview first.** Nothing is written until the per-repository plan or change table is on screen.
- **No duplicates.** Before each create, the app lists that repository's automations again and skips it if a match appeared since the review.
- **Delete by ID only.** Each automation is fetched by ID right before it's deleted. If its name or type changed since the review, it's skipped.
- **No double writes.** If a connection drops mid-write, the app reads the current state before retrying, so a write that may have gone through isn't repeated.
- **Typed confirmation.** Deletions need the organization name typed in first.
- **Pauses for review.** If GitHub rejects the configuration (`422`) or reports missing permissions, the run pauses so you can stop or continue. A rejected token (`401`) stops the run.
- **Rate-limit aware.** Writes are spaced at least a second apart, and every request respects GitHub's rate-limit headers.
- **Full report.** Every run ends with a per-repository ledger and a CSV report.

## Good to know

- The agent automation API is in public preview, so GitHub may change it.
- [List automations for user](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#list-automations-for-user) returns only automations you created. Shared automations other people created show up when you choose **Check every repository**, which takes about 6 minutes for 4,000 repositories.
- Other people's personal automations are never visible to you.
- Edit changes one automation at a time.
- The app needs its local API companion, because GitHub's agent automation endpoints don't accept requests made directly from a browser. [Architecture](architecture.md) has the details.
