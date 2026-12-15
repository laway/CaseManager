FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim
# git: the server shells out to it for a run's baseCommit and --since
# statistics (src/core/manager.ts); without it those silently degrade to
# null. safe.directory: a host-mounted repo is owned by the host user, not
# root, and git refuses it as dubious ownership otherwise.
RUN apt-get update \
  && apt-get install -y --no-install-recommends git \
  && rm -rf /var/lib/apt/lists/* \
  && git config --system --add safe.directory /project
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
ENTRYPOINT ["node", "dist/mcp/server.js"]
CMD ["--project", "/project"]
