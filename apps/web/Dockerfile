FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@10.34.3

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
RUN pnpm --filter @home-manager/web install --frozen-lockfile
COPY apps/web/ apps/web/

# Vite embeds these public values into the client bundle. Do not pass secrets.
ARG VITE_CLERK_PUBLISHABLE_KEY
ARG VITE_API_BASE_URL
RUN test -n "$VITE_CLERK_PUBLISHABLE_KEY" && test -n "$VITE_API_BASE_URL" \
    && pnpm --filter @home-manager/web build

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
COPY --from=build --chown=node:node /app/apps/web/.output/ ./
USER node
EXPOSE 8080
CMD ["node", "server/index.mjs"]
