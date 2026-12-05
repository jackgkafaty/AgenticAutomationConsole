# API reference

The app talks only to the [GitHub REST API](https://docs.github.com/en/enterprise-cloud@latest/rest?apiVersion=2026-03-10), and it pins [API version](https://docs.github.com/en/enterprise-cloud@latest/rest/about-the-rest-api/api-versions?apiVersion=2026-03-10) `2026-03-10` on every request. Requests go from the browser to the local API companion, which forwards an allowlist of routes to `https://api.github.com`. [Architecture](architecture.md) explains why.

> [!NOTE]
> The agent automation endpoints are in public preview and subject to change.

## Endpoints the app uses

| # | Method | Endpoint | Purpose in the app | Used in | GitHub documentation |
| --- | --- | --- | --- | --- | --- |
| 1 | `GET` | `/user` | Confirms the token works and identifies who is signed in. For classic tokens, the `X-OAuth-Scopes` response header shows which scopes the token has. | Connect | [Get the authenticated user](https://docs.github.com/en/enterprise-cloud@latest/rest/users/users?apiVersion=2026-03-10#get-the-authenticated-user) |
| 2 | `GET` | `/orgs/{org}` | Confirms the organization exists and the token can see it, and supplies the name and avatar in the header. | Connect | [Get an organization](https://docs.github.com/en/enterprise-cloud@latest/rest/orgs/orgs?apiVersion=2026-03-10#get-an-organization) |
| 3 | `GET` | `/orgs/{org}/repos` | Loads every repository in the organization: 100 per page, with pages fetched 6 at a time. Each repository's visibility, archived state, and your permissions decide whether it can host an automation. | Right after connecting. The list feeds the Create repository picker, eligibility, and full checks. | [List organization repositories](https://docs.github.com/en/enterprise-cloud@latest/rest/repos/repos?apiVersion=2026-03-10#list-organization-repositories) |
| 4 | `GET` | `/orgs/{org}/copilot/model-policies` | Narrows the model list to the models the organization's policy enables. If the token can't read the policy, the app falls back to GitHub's published cloud agent model list and shows a notice. | Create and Edit (Model section) | [Get model policies for an organization](https://docs.github.com/en/enterprise-cloud@latest/rest/copilot/copilot-model-policy-management?apiVersion=2026-03-10#get-model-policies-for-an-organization) |
| 5 | `GET` | `/agents/automations` | Lists every automation **you created** across all repositories, personal and shared, in one paginated call with pages fetched 4 at a time. This one call powers the Create quick check, the Edit list, and the Delete matches and name suggestions. | Create (review), Edit, Delete | [List automations for user](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#list-automations-for-user) |
| 6 | `GET` | `/agents/repos/{owner}/{repo}/automations` | Lists one repository's automations: every shared automation, including other people's, plus your personal ones. It serves five uses:<br>• Optional full checks.<br>• The re-check right before each create.<br>• Settling a create the network left uncertain.<br>• Fallback searches.<br>• ID suggestions for the "Other automations" triggers. | Create, Edit, Delete | [List automations for a repository](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#list-automations-for-a-repository) |
| 7 | `POST` | `/agents/repos/{owner}/{repo}/automations` | Creates the configured automation in each selected repository. | Create (deploy) | [Create an automation for a repository](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#create-an-automation-for-a-repository) |
| 8 | `GET` | `/agents/repos/{owner}/{repo}/automations/available-triggers` | Lists the triggers GitHub supports for a repository, with each trigger's filter fields. The app builds the trigger picker and its fields from this response. | Create and Edit (Triggers section) | [List available automation triggers for a repository](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#list-available-automation-triggers-for-a-repository) |
| 9 | `GET` | `/agents/repos/{owner}/{repo}/automations/available-tools` | Lists the tool groups and MCP servers an automation can use in a repository. The app builds the tool picker from this response. | Create and Edit (Permissions section) | [List available automation tools for a repository](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#list-available-automation-tools-for-a-repository) |
| 10 | `GET` | `/agents/repos/{owner}/{repo}/automations/{automation_id}` | Loads an automation's full configuration, including its prompt, so you can edit it. Delete also uses it to confirm an automation still has the reviewed name and type before deleting, and to settle a deletion the network left uncertain. | Edit, Delete | [Get an automation](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#get-an-automation) |
| 11 | `PATCH` | `/agents/repos/{owner}/{repo}/automations/{automation_id}` | Saves an edit. Only the fields you changed are sent. | Edit (save) | [Update an automation](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#update-an-automation) |
| 12 | `DELETE` | `/agents/repos/{owner}/{repo}/automations/{automation_id}` | Deletes the automation from each selected repository. | Delete (run) | [Delete an automation](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#delete-an-automation) |

All of these routes, and nothing else, are on the companion's allowlist in [`server/githubProxy.ts`](../server/githubProxy.ts). The typed functions that call them live in [`src/api/github.ts`](../src/api/github.ts).

## Token permissions per endpoint

| Endpoint | Fine-grained token | Classic token |
| --- | --- | --- |
| `GET /user` | No permission needed | No scope needed |
| `GET /orgs/{org}` | No permission needed | No scope needed. Owners with `admin:org` see full details. |
| `GET /orgs/{org}/repos` | **Metadata: read**, granted automatically with repository access | `repo` to include private and internal repositories |
| `GET /orgs/{org}/copilot/model-policies` | **Organization Administration: write**, used by an organization owner | `admin:org` or `repo`, used by an organization owner |
| Agent automation reads: #5, #6, #8, #9, #10 | **Agent tasks: read** | `repo` |
| Agent automation writes: #7, #11, #12 | **Agent tasks: write** | `repo` |

If the organization uses SAML single sign-on, authorize the token for it. The model policy is optional: when it can't be read, the app keeps working with GitHub's published model list.

## When each call happens

```mermaid
sequenceDiagram
  autonumber
  participant App as Browser app
  participant GH as GitHub API (via companion)
  Note over App,GH: Connect
  App->>GH: GET /user
  App->>GH: GET /orgs/{org}
  App->>GH: GET /orgs/{org}/repos (all pages, 6 at a time)
  Note over App,GH: Create
  App->>GH: GET …/available-triggers, …/available-tools, …/automations (source repository)
  App->>GH: GET /orgs/{org}/copilot/model-policies
  App->>GH: GET /agents/automations?type=… (quick check)
  loop Each selected repository, one at a time
    App->>GH: GET …/{repo}/automations (re-check)
    App->>GH: POST …/{repo}/automations
  end
  Note over App,GH: Edit
  App->>GH: GET /agents/automations
  App->>GH: GET …/automations/{automation_id}
  App->>GH: PATCH …/automations/{automation_id}
  Note over App,GH: Delete
  App->>GH: GET /agents/automations?type=… (matches)
  loop Each selected match, one at a time
    App->>GH: GET …/automations/{automation_id} (confirm)
    App->>GH: DELETE …/automations/{automation_id}
  end
```

The optional **Check every repository** action adds one `GET /agents/repos/{owner}/{repo}/automations` per eligible repository. It's needed only to include shared automations that other people created, because [List automations for user](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#list-automations-for-user) returns only automations the caller created.

### By flow

| Flow | Calls, in order | Writes |
| --- | --- | --- |
| Connect | #1, #2, then #3 in the background | None |
| Create | #8, #9, and #6 for the source repository<br>#4<br>#5 for the quick check (#6 per repository for an optional full check)<br>Per repository: #6, then #7 | One `POST` per repository, serial |
| Edit | #5 (optional full check: #6 per repository)<br>#10<br>#8, #9, and #6 for that repository<br>#4<br>#11 | One `PATCH` |
| Delete | #5 for suggestions and matches (optional full check: #6 per repository)<br>Per match: #10, then #12 | One `DELETE` per repository, serial |

## How requests are made

| Behavior | Detail |
| --- | --- |
| Headers | `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2026-03-10`, and the `agentic-automation-console` user agent |
| Page size | `per_page=100` on every list |
| Parallel pages | When the first page's `Link` header includes a `last` page, pages 2 through last load in parallel. Otherwise the app follows `next`, reusing only the query string, because GitHub may point it at an ID-based path. [Using pagination](https://docs.github.com/en/enterprise-cloud@latest/rest/using-the-rest-api/using-pagination-in-the-rest-api?apiVersion=2026-03-10) |
| Request rate | The browser client starts at most **12 requests per second** in total, about 720 per minute. That stays under GitHub's [secondary rate limits](https://docs.github.com/en/enterprise-cloud@latest/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2026-03-10). |
| Full checks | 8 repositories in flight at once, within the same 12-per-second throttle |
| Writes | One at a time, at least 1 second apart, as [GitHub's best practices](https://docs.github.com/en/enterprise-cloud@latest/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2026-03-10) recommend for mutating requests |
| Rate-limit retries | The app waits for `Retry-After`, then the `X-RateLimit-Reset` time, then backs off exponentially starting at one minute, for up to 3 retries |
| Uncertain results | A network failure or 5xx response on a write is re-read before any retry, so nothing is created or deleted twice |
| Review pauses | A `422`, or a `403` that includes `X-Accepted-GitHub-Permissions`, pauses a bulk run so you can stop or continue |
| Stops | A `401` stops a bulk run, because every later request would fail the same way |

## Agent automation endpoints the app doesn't use yet

GitHub's agent automation API has 19 endpoints. The app uses 8 of them (#5 through #12 above). These are the other 11:

| Method | Endpoint | What it does | GitHub documentation |
| --- | --- | --- | --- |
| `GET` | `/agents/repos/{owner}/{repo}/automation-tags` | Lists the automation tags in a repository | [List automation tags in a repository](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#list-automation-tags-in-a-repository) |
| `POST` | `/agents/repos/{owner}/{repo}/automation-tags` | Creates an automation tag | [Create an automation tag in a repository](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#create-an-automation-tag-in-a-repository) |
| `GET` | `/agents/repos/{owner}/{repo}/automation-tags/{tag_id}` | Gets an automation tag | [Get an automation tag in a repository](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#get-an-automation-tag-in-a-repository) |
| `PATCH` | `/agents/repos/{owner}/{repo}/automation-tags/{tag_id}` | Updates an automation tag | [Update an automation tag in a repository](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#update-an-automation-tag-in-a-repository) |
| `DELETE` | `/agents/repos/{owner}/{repo}/automation-tags/{tag_id}` | Deletes an automation tag | [Delete an automation tag in a repository](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#delete-an-automation-tag-in-a-repository) |
| `PUT` | `/agents/repos/{owner}/{repo}/automations/{automation_id}/tags/{tag_id}` | Attaches a tag to an automation | [Attach an automation tag](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#attach-an-automation-tag) |
| `DELETE` | `/agents/repos/{owner}/{repo}/automations/{automation_id}/tags/{tag_id}` | Detaches a tag from an automation | [Detach an automation tag](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#detach-an-automation-tag) |
| `GET` | `/agents/repos/{owner}/{repo}/automations/{automation_id}/revisions` | Lists an automation's revisions | [List revisions for an automation](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#list-revisions-for-an-automation) |
| `GET` | `/agents/repos/{owner}/{repo}/automations/{automation_id}/revisions/{revision_id}` | Gets one revision | [Get an automation revision](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#get-an-automation-revision) |
| `GET` | `/agents/repos/{owner}/{repo}/automations/{automation_id}/tasks` | Lists the tasks (runs) an automation started | [List tasks for an automation in a repository](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#list-tasks-for-an-automation-in-a-repository) |
| `POST` | `/agents/repos/{owner}/{repo}/automations/{automation_id}/tasks` | Runs an automation manually, with optional context of up to 10,000 characters | [Run an automation](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10#run-an-automation) |

To add one of these, see [Adding a GitHub endpoint](development.md#adding-a-github-endpoint).

## Related documentation

- [REST API endpoints for agent automations](https://docs.github.com/en/enterprise-cloud@latest/rest/agent-automations/agent-automations?apiVersion=2026-03-10)
- [REST API endpoints for repositories](https://docs.github.com/en/enterprise-cloud@latest/rest/repos/repos?apiVersion=2026-03-10)
- [Changing the AI model for Copilot cloud agent](https://docs.github.com/en/enterprise-cloud@latest/copilot/how-tos/use-copilot-agents/cloud-agent/changing-the-ai-model): the source for the app's model and reasoning-effort catalog
- [Supported AI models](https://docs.github.com/en/enterprise-cloud@latest/copilot/reference/ai-models/supported-models)
- [Rate limits for the REST API](https://docs.github.com/en/enterprise-cloud@latest/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2026-03-10)
- [API versions](https://docs.github.com/en/enterprise-cloud@latest/rest/about-the-rest-api/api-versions?apiVersion=2026-03-10)
