# Build from the repository root, because the lockfile lives there:
#   docker build -f web/Dockerfile -t grounded-helpdesk-web .

# ---- Stage 1: build the Next.js app ---------------------------------------
FROM node:22-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
COPY web/package.json web/
RUN npm ci -w web --include-workspace-root=false

COPY web web
RUN npm run build -w web

# ---- Stage 2: what actually runs ------------------------------------------
# output: 'standalone' already copied the server and only the dependencies it
# uses into .next/standalone, so no npm install is needed here.
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000

COPY --from=build /app/web/.next/standalone ./
COPY --from=build /app/web/.next/static web/.next/static

USER node
EXPOSE 3000
CMD ["node", "web/server.js"]
