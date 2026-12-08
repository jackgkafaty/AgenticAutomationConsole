# Container

Runs the Agentic Automation Console with Docker and nothing else: no Node.js, no `npm install`, no build step. The app is unchanged: the image holds its production build, its own GitHub API proxy, its Copilot prompt improvement, and its security policy, served by a small production server, [`server.mjs`](server.mjs).

## Why not `vite preview`

Outside a container, `npm run local` serves the build with `vite preview`, which [Vite says isn't meant as a production server](https://vite.dev/guide/static-deploy). The image doesn't use it. `server.mjs` uses only Node.js and the app's own modules: it serves `dist/` and loads `server/githubProxy.ts`, `server/copilotPrompt.ts`, and `server/contentSecurityPolicy.ts` directly, so requests to GitHub, prompt improvement, and the security headers behave exactly as they do with `vite preview`. Its one npm package at run time is the [Copilot SDK](https://github.com/microsoft/copilot-sdk), with the Copilot runtime for the image's platform, which improves prompts. That runtime is about 200 MB of the image. The app's browser libraries are already bundled in the build, so the image doesn't carry them. `npm run prod` runs the same server without Docker.

It's still a tool for one person on their own computer, like the app itself. The proxy relays the token from your browser and only accepts requests addressed to `localhost`, so the container isn't meant to be hosted on a shared server.

## Run it

Install [Docker Desktop](https://docs.docker.com/get-started/get-docker/) (Windows or macOS) or Docker Engine (Linux), then:

1. Pull the image:

   ```sh
   docker pull ghcr.io/jackgkafaty/agentic-automation-console:latest
   ```

2. Start it:

   ```sh
   docker run --rm -p 127.0.0.1:4173:4173 ghcr.io/jackgkafaty/agentic-automation-console:latest
   ```

3. Open <http://127.0.0.1:4173>, then choose **Login with GitHub** or **Login with a token**. Stop it with <kbd>Ctrl</kbd>+<kbd>C</kbd>.

The same commands work in Windows PowerShell, macOS Terminal, and Linux shells. No GitHub sign-in is needed to pull: the image is public.

To keep it running in the background instead:

```sh
docker run -d --name agentic-automation-console -p 127.0.0.1:4173:4173 ghcr.io/jackgkafaty/agentic-automation-console:latest
docker stop agentic-automation-console    # stop it
docker start agentic-automation-console   # start it again
docker rm -f agentic-automation-console   # remove it
```

- **Windows:** Docker Desktop must run Linux containers, its default with the WSL 2 backend. If Docker Desktop is set to Windows containers, choose **Switch to Linux containers** from its tray icon.
- **Platforms:** the image is published for `linux/amd64` (Windows PCs, Intel Macs, most Linux machines) and `linux/arm64` (Apple silicon Macs, Windows on Arm, Arm Linux). Docker picks the right one automatically.
- **A different port:** change only the first number, for example `-p 127.0.0.1:8080:4173`, then open <http://127.0.0.1:8080>.
- **Your own OAuth App:** Login with GitHub uses the console's OAuth App. To use one your organization registers instead, with **Enable Device Flow** checked, add `-e AAC_GITHUB_CLIENT_ID=<its client ID>` to `docker run`. It needs no client secret.
- **Updating:** pull the image again, then start it again. A background container has to be removed and started anew to use the new image.

### Why `127.0.0.1`

The app's local server relays your token to `api.github.com`. Publishing the port on `127.0.0.1` keeps it reachable only from your own computer, the same as running the app without a container. Open it as `127.0.0.1` or `localhost`: the app's proxy refuses requests addressed to any other host name.

The container keeps nothing. Your token, including one from Login with GitHub, stays in the browser tab's memory, and the container runs as an unprivileged user.

## Build it yourself

From the repository root:

```sh
docker build -f Container/Dockerfile -t agentic-automation-console .
docker run --rm -p 127.0.0.1:4173:4173 agentic-automation-console
```

The build installs the exact versions in `package-lock.json` from the public npm registry (`registry.npmjs.org`). If a company policy blocks it, use the published image above: GitHub builds it, so running it needs no access to npm at all.

To build locally anyway, go through your company's npm mirror by passing the npm settings file that names it as a build secret. It's used only during the install and isn't stored in the image. `npm config get userconfig` and `npm config get globalconfig` show which files your npm uses:

```sh
# macOS and Linux
docker build --secret id=npmrc,src="$(npm config get globalconfig)" -f Container/Dockerfile -t agentic-automation-console .
```

```powershell
# Windows PowerShell
docker build --secret id=npmrc,src="$(npm config get globalconfig)" -f Container/Dockerfile -t agentic-automation-console .
```

The mirror must carry every package version in the lockfile.

## How it's published

[`.github/workflows/container.yml`](../.github/workflows/container.yml) builds the image for both platforms and publishes it to GitHub Container Registry (workflows have to live in `.github/workflows`; everything else is in this folder). It runs when the app or the container files change on `main`, for version tags, and on demand from the **Actions** tab. Pull requests build the image without publishing it.

| Tag | Published for |
| --- | --- |
| `latest` | Every change on `main` |
| `sha-<commit>` | Every published build, to pin an exact version |
| `1.2.3` and `1.2` | Tags such as `v1.2.3` |

Each image carries build provenance and a software bill of materials.

The package is public, linked to this public repository, so anyone can pull it without signing in.

## Files

| File | Purpose |
| --- | --- |
| `Dockerfile` | Builds the app, installs the Copilot SDK with the Copilot runtime for the image's CPU and Alpine's C library (natively, even for the other architecture), then puts the build, the SDK, the app's proxy, Copilot, and security policy modules, and `server.mjs` on Node. |
| `server.mjs` | The production server, also used by `npm run prod`: serves the build on port 4173 with long-lived caching for hashed files, mounts the app's GitHub proxy, Copilot prompt improvement, and security headers, refuses host names other than `localhost` and IP addresses, and stops on <kbd>Ctrl</kbd>+<kbd>C</kbd> or `docker stop`. It listens on `127.0.0.1` unless given `--host`; the image passes `--host 0.0.0.0`. |
| `Dockerfile.dockerignore` | Keeps `node_modules`, `dist`, and Git data out of the build. |
| `README.md` | This guide. |
