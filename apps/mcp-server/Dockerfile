# Build from the repo root: docker build -f apps/mcp-server/Dockerfile .
#
# The adapter is plain ESM with no build step. It keeps its own dependency
# manifest instead of sharing the monorepo root, so the image installs three
# packages rather than the whole NestJS/Angular toolchain.

FROM node:24-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

COPY apps/mcp-server/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund \
  && npm cache clean --force

COPY apps/mcp-server/index.mjs ./

USER node
EXPOSE 5600
CMD ["node", "index.mjs"]
