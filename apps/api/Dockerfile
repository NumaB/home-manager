FROM node:24-bookworm-slim AS base
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*

FROM base AS dependencies
WORKDIR /app
RUN npm install --global pnpm@10.34.3
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json

FROM dependencies AS build-dependencies
RUN pnpm --filter @home-manager/api install --frozen-lockfile

FROM build-dependencies AS build
COPY apps/api/ apps/api/
# Prisma requires a URL to load its config, but generation does not connect.
RUN DATABASE_URL=postgresql://build@localhost:5432/build pnpm --filter @home-manager/api build \
    && client=$(realpath apps/api/node_modules/@prisma/client) \
    && cp -a "$(dirname "$(dirname "$client")")/.prisma" /generated-prisma

# Build this image explicitly with --target migration-worker.
FROM base AS migration-worker
WORKDIR /app/apps/api
COPY --from=build-dependencies /app/node_modules /app/node_modules
COPY --from=build-dependencies /app/apps/api/node_modules ./node_modules
COPY apps/api/prisma.config.ts ./
COPY apps/api/prisma/ ./prisma/
COPY apps/api/migration-worker.mjs ./
# Provision Prisma's schema engine at build time; not on the first request.
RUN DATABASE_URL=postgresql://build@localhost:5432/build \
    node node_modules/prisma/build/index.js --version
ARG RELEASE_SHA
RUN node -e 'const sha = process.argv[1]; if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("RELEASE_SHA must be a full Git SHA"); require("node:fs").writeFileSync("release-sha", sha) ' "$RELEASE_SHA"
ENV NODE_ENV=production PORT=8080
USER node
EXPOSE 8080
CMD ["node", "migration-worker.mjs"]

FROM dependencies AS production-dependencies
RUN pnpm --filter @home-manager/api install --prod --frozen-lockfile
COPY --from=build /generated-prisma /generated-prisma
# The virtual store path differs when the Prisma CLI dev dependency is absent.
RUN client=$(realpath apps/api/node_modules/@prisma/client) \
    && mv /generated-prisma "$(dirname "$(dirname "$client")")/.prisma"

FROM base AS runtime
ENV NODE_ENV=production PORT=8080
COPY --from=production-dependencies --chown=node:node /app/node_modules /app/node_modules
COPY --from=production-dependencies --chown=node:node /app/apps/api/node_modules /app/apps/api/node_modules
COPY --from=build --chown=node:node /app/apps/api/dist /app/apps/api/dist
WORKDIR /app/apps/api
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
