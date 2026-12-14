# Build from the repository root, because the lockfile lives there:
#   docker build -f api/Dockerfile -t grounded-helpdesk-api .

# ---- Stage 1: compile TypeScript ------------------------------------------
FROM node:22-slim AS build
WORKDIR /app

# Copy only the manifests first. As long as they do not change, Docker reuses
# the cached npm install below, even when the source code changes.
COPY package.json package-lock.json ./
COPY api/package.json api/
RUN npm ci -w api --include-workspace-root=false

COPY api/tsconfig.json api/tsconfig.build.json api/
COPY api/src api/src
RUN npm run build -w api

# ---- Stage 2: what actually runs ------------------------------------------
# Starts again from a clean image: no compiler, no tests, no dev dependencies.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY api/package.json api/
RUN npm ci -w api --include-workspace-root=false --omit=dev && npm cache clean --force

COPY --from=build /app/api/dist api/dist
COPY api/migrations api/migrations

WORKDIR /app/api
# npm installs the node-pg-migrate command in the root node_modules.
ENV PATH=/app/node_modules/.bin:$PATH
# Do not run as root inside the container.
USER node
EXPOSE 3001

# Migrations are not run here: the same image runs them as a separate one-off
# step (see the migrate service in docker-compose.yaml) before the API starts.
CMD ["node", "dist/index.js"]
