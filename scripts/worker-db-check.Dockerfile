FROM node:24-bookworm-slim
WORKDIR /probe
RUN npm install --no-audit --no-fund --ignore-scripts --save-exact pg@8.23.1
COPY scripts/production-db-probe.mjs scripts/worker-db-check.mjs ./
ARG RELEASE_SHA
RUN node -e 'const sha = process.argv[1]; if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("RELEASE_SHA must be a full Git SHA"); require("node:fs").writeFileSync("release-sha", sha)' "$RELEASE_SHA"
USER node
EXPOSE 8080
CMD ["node", "worker-db-check.mjs"]
