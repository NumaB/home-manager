FROM node:24-bookworm-slim
WORKDIR /probe
RUN npm install --no-audit --no-fund --ignore-scripts --save-exact pg@8.23.1
COPY scripts/production-db-probe.mjs ./
USER node
EXPOSE 8080
CMD ["node", "production-db-probe.mjs"]
