# Grokbot server image.
#
# The first stage installs dependencies and builds the web app and the server.
# The second stage keeps only what the server needs to run, so the image stays
# small. Data (database, library, browser profiles) lives in /app/data, which
# docker-compose.yml mounts as a volume.

FROM node:22-bookworm-slim AS build
WORKDIR /app

# Build tools: better-sqlite3 may compile its native module during npm ci.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

# Package files first so this layer is cached while only source files change.
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/
COPY desktop/package.json desktop/
RUN npm ci

COPY server/ server/
COPY web/ web/
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist

EXPOSE 8787
CMD ["node", "server/dist/index.js"]
