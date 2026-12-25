# Proves Rulark packages as a plain Node image (ADR 0002, portability fitness function).
# Slice 1 has no login, so the server binds to 127.0.0.1 and is not reachable from
# outside the container yet.
FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev
COPY tsconfig.json ./
# .dockerignore leaves out src/cloud, which only Rulark Cloud runs (ADR 0008).
COPY src ./src
COPY drizzle ./drizzle
COPY scripts ./scripts
CMD ["node_modules/.bin/tsx", "src/entry/node-main.ts"]
