# syntax=docker/dockerfile:1

# Agentic Automation Console, packaged as is: the app's production build, its own GitHub API proxy, Copilot prompt
# improvement, and security policy, served by a small Node server (Container/server.mjs). Running it takes Docker and
# nothing else.
#
# Build from the repository root:
#   docker build -f Container/Dockerfile -t agentic-automation-console .
# Run, reachable only from this computer:
#   docker run --rm -p 127.0.0.1:4173:4173 agentic-automation-console
# Behind a company npm mirror, pass its settings as a build secret; they're used for the install and never stored:
#   docker build --secret id=npmrc,src="$(npm config get globalconfig)" -f Container/Dockerfile -t agentic-automation-console .

ARG NODE_VERSION=24

# 1. Build the app once, natively on the machine doing the build. The result is plain HTML, CSS, and JavaScript, the
#    same for every platform.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-alpine AS build
# Flaky connections to the npm registry are retried rather than failing the build.
ENV npm_config_fetch_retries=5 npm_config_fetch_retry_mintimeout=10000 npm_config_fetch_retry_maxtimeout=60000
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc,required=false \
    npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build

# 2. The server's one npm package at run time, the Copilot SDK, which improves prompts. npm picks the SDK's Copilot
#    runtime by the image's CPU and C library (musl on Alpine), so this runs natively on the build machine too and an
#    arm64 image still builds on an amd64 runner without emulation. The app's browser libraries are already bundled in
#    dist/, so they aren't installed here.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-alpine AS server-deps
ARG TARGETARCH
ENV npm_config_fetch_retries=5 npm_config_fetch_retry_mintimeout=10000 npm_config_fetch_retry_maxtimeout=60000
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc,required=false \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund --os=linux --libc=musl \
      --cpu="$(if [ "$TARGETARCH" = amd64 ]; then echo x64; else echo "$TARGETARCH"; fi)"

# 3. The image: Node, the build, the Copilot SDK, the app's proxy, Copilot, and security policy modules (which
#    server.mjs loads as TypeScript), and Container/server.mjs, the production server `npm run prod` also uses. The files
#    belong to root, so the unprivileged `node` user it runs as can read them but not change them. It keeps nothing: the
#    token stays in the browser tab, and each prompt improvement's Copilot runtime works in a temporary folder it deletes.
FROM node:${NODE_VERSION}-alpine
LABEL org.opencontainers.image.title="Agentic Automation Console" \
      org.opencontainers.image.description="View, create, edit, run, and delete GitHub Copilot agent automations across an organization's repositories." \
      org.opencontainers.image.source="https://github.com/jackgkafaty/AgenticAutomationConsole" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY --from=server-deps /app/node_modules ./node_modules
COPY server ./server
COPY --from=build /app/dist ./dist
# The same layout as the repository, so the same server.mjs runs here and with `npm run prod`.
COPY Container/server.mjs ./Container/server.mjs
USER node
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:4173/ || exit 1
# Inside the container the server listens on every interface, because a server listening only on 127.0.0.1 can't be
# published. Publish it on 127.0.0.1 (as above) to keep it on this computer. It refuses requests addressed to other host
# names, the app's proxy refuses any not addressed to localhost, and Ctrl+C or `docker stop` stops it.
CMD ["node", "Container/server.mjs", "--host", "0.0.0.0"]
