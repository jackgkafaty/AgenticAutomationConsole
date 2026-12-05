# User guide

## What you need

- **Node.js 22.12 or later**, to run the app and its local API companion.
- **A current browser**, such as Chrome, Edge, Safari, or Firefox.
- **A GitHub token** for a user with write access to the target repositories, as described next.
- Repositories that are private or internal, with Copilot cloud agent and automations enabled.

## Create a token

### Fine-grained personal access token (recommended)

1. In GitHub, open **Settings → Developer settings → Personal access tokens → Fine-grained tokens**, then choose **Generate new token**.
2. Set **Resource owner** to the organization.
3. Under **Repository access**, choose the repositories you'll manage, or **All repositories**.
4. Under **Repository permissions**, set **Agent tasks** to **Read and write**. **Metadata: Read** is included automatically.
5. Generate the token and copy it.

### Classic personal access token

Grant the `repo` scope.

### Optional: the organization's model policy

The model list can follow your organization's Copilot model policy, but only organization owners can read that policy. Reading it takes the **Administration** organization permission (write) for a fine-grained token, or the `admin:org` or `repo` scope for a classic token. Without it, the app shows GitHub's published Copilot cloud agent models instead, and GitHub still rejects a model your organization has turned off when you deploy. [API reference](api-reference.md#token-permissions-per-endpoint) lists the permission for every endpoint.

> [!IMPORTANT]
> If the organization uses SAML single sign-on, authorize the token for it after you create it.

## Run the app

```sh
npm install
npm run dev     # development, with hot reload, at http://127.0.0.1:5173
```

Or run the production build, which can be installed as an app:

```sh
npm run local   # builds, then serves at http://127.0.0.1:4173
```

To install it, open <http://127.0.0.1:4173>, then choose **Install app** in the header (Chrome or Edge) or **File → Add to Dock** (Safari). The installed app has shortcuts for Create, Edit, and Delete. It still needs `npm run local` running to reach GitHub.

## Connect

1. Enter the organization name, such as `octo-org`, or paste its URL, then choose **Continue**.
2. Paste the token, then choose **Connect**. The app checks the token against GitHub, then opens the actions page.

The token stays in the page's memory only. Refreshing the page or choosing **Sign out** clears it.

## Deploy one automation to many repositories

1. Choose **Create automation**.
2. **Configure.** Fill in the form:
   - **Load options from.** Pick a repository you plan to deploy to. Triggers and tools are loaded from it.
   - **Basics.** Give the automation a name and choose its type. **Shared** belongs to each repository and runs as Copilot. **Personal** is yours alone and runs as you.
   - **Triggers.** Add one or more triggers. Fill in any filters, and choose the run permissions where offered.
   - **Prompt.** Write instructions in Markdown, and check them in the preview.
   - **Model.** Choose a model and reasoning effort, or leave it on **Auto**.
   - **Permissions.** Choose tools, who can start event-triggered runs, and whether continuous history is on.

   Choose **Choose repositories**. Any problems are highlighted, and the page scrolls to the first one.
3. **Repositories.** Search, filter, and tick repositories, 50 per page. To deploy everywhere, choose **Select all *N* eligible**, then **Continue**.
4. **Review.** The plan marks each repository **Will create**, **Already exists**, or **Blocked**:
   - To include shared automations other people created, choose **Check every repository now**.
   - Expand **Prompt** or **API request** to see exactly what will be sent.
5. **Deploy.** Watch the progress bar and results ledger fill in.
   - **Pause** stops after the current repository. **Stop** ends the run.
   - If GitHub rejects the configuration, the run pauses so you can **Stop** or **Continue with the rest**.
   - Choose **Download report (CSV)** when the run ends.

## Edit an automation

1. Choose **Edit automation**. The list shows the agent automations GitHub returns for the organization: everything you created, in one request.
2. To include shared automations other people created, choose **Check every repository**.
3. Filter by automation or repository name, or by type, then select one and choose **Edit**.
4. Change what you need, then choose **Review changes**.
5. Check the before-and-after table, then choose **Save changes**. Only the changed fields are sent.

## Delete an automation

1. Choose **Delete automation**.
2. Type the exact name and choose the type, or click one of the suggested automations you created. Then choose **Find matches**.
3. The list shows every repository where GitHub has that automation, all selected:
   - Untick any repository where you want to keep it.
   - For shared automations, **Check every repository** adds ones other people created.
4. Type the organization name to confirm, then choose **Delete from *N* repositories**.
5. Watch the progress, then choose **Download report (CSV)**.

## Reports

Create and Delete each produce a CSV report with these columns:

| Column | Contents |
| --- | --- |
| Repository | `owner/name` |
| Result | **Succeeded**, **Skipped**, **Failed**, or **Uncertain**. Repositories that weren't attempted say why, such as *Not deployed: Already exists* or *Not deleted: Not selected*. |
| Details | What happened, in plain language |
| Automation ID | The created, existing, or deleted automation's ID |

## Troubleshooting

| You see | What it means | What to do |
| --- | --- | --- |
| *GitHub rejected the token. It may be invalid, expired, or revoked.* | `401`: the token doesn't work | Create a new token, then connect again. |
| *Authorize this token for SAML single sign-on in this organization, then try again.* | The organization enforces SAML SSO | Authorize the token for the organization in your token settings. |
| *The token is missing permissions: …* | `403` with the permissions the endpoint accepts | Add the listed permission, usually **Agent tasks: Read and write**. |
| *Not found. This token can’t access the repository, or automations aren’t available in it.* | `404` on an automation endpoint | Give the token access to the repository, and check that automations are enabled there. |
| *GitHub rejected the request: …* | `422`: GitHub refused the configuration | Read GitHub's message. It usually names the field, such as a trigger filter, model, or tool. |
| *Waiting for GitHub’s rate limit* | GitHub asked the app to slow down | Nothing. The run resumes on its own when GitHub allows it. |
| A notice that the organization's model policy can't be read | The token can't read the policy (owners only) | Nothing required. The app uses GitHub's published model list. |
| Edit or Delete doesn't list an automation you expect | It's a shared automation someone else created | Choose **Check every repository**. |
| A repository can't be selected | It isn't eligible: archived, disabled, public, or no write access | The reason is shown on its row. Fix the repository, or leave it out. |
| *Could not reach the local API companion. Make sure the app is still running (npm run dev).* | The dev or preview server stopped | Start `npm run dev` or `npm run local` again. |
| You're signed out after a refresh | Tokens are never saved | Connect again. |
| `npm install` fails with `EALLOWREMOTE` | npm 12 refuses tarballs from your registry's storage host | Run `npm install --allow-remote=all` for that install. |
