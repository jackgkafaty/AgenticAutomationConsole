# syntax=docker/dockerfile:1

# Agentic Automation Console, packaged as is: the same production build served by the same `vite preview` server, with
# the app's own GitHub API proxy and security headers. Running it takes Docker and nothing else.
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

# 2. Install the exact locked packages `vite preview` runs with, for the image's platform. npm picks the matching native
#    binaries (Rolldown, LightningCSS) from the lockfile, so an arm64 image builds on an amd64 runner without emulation.
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-alpine AS packages
ARG TARGETARCH
ENV npm_config_fetch_retries=5 npm_config_fetch_retry_mintimeout=10000 npm_config_fetch_retry_maxtimeout=60000
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc,required=false \
    case "$TARGETARCH" in \
      amd64) cpu=x64 ;; \
      arm64) cpu=arm64 ;; \
      *) echo "Unsupported platform: $TARGETARCH" >&2; exit 1 ;; \
    esac \
 && npm ci --ignore-scripts --no-audit --no-fund --os=linux --cpu="$cpu" --libc=musl \
 && npm cache clean --force

# 3. The image: Node, the locked packages, the build, and the server plugins the app's own Vite config loads. It runs as
#    the unprivileged `node` user and keeps nothing: the token stays in the browser tab, as it does outside a container.
FROM node:${NODE_VERSION}-alpine
LABEL org.opencontainers.image.title="Agentic Automation Console" \
      org.opencontainers.image.description="View, create, edit, run, and delete GitHub Copilot agent automations across an organization's repositories." \
      org.opencontainers.image.source="https://github.com/jackgkafaty/AgenticAutomation_CLI" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=packages --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json vite.config.ts ./
COPY --chown=node:node server ./server
COPY --chown=node:node Container/start.mjs ./start.mjs
USER node
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:4173/ || exit 1
# start.mjs runs `vite preview` on every interface inside the container, because the app's config listens on 127.0.0.1,
# which a container can't publish, and it makes Ctrl+C and `docker stop` stop the server. Publish it on 127.0.0.1 (as
# above) to keep it on this computer; the app's proxy also refuses requests that aren't addressed to localhost.
CMD ["node", "start.mjs"]
