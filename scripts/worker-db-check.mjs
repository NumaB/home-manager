import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { probeDatabase } from "./production-db-probe.mjs";

const path = "/diagnostics/db";
const shaPattern = /^[a-f0-9]{40}$/;

export function createWorkerDbCheckServer({
  revision,
  makeClient,
  env = process.env,
  report = console.info,
  timeoutMs = 12_000,
}) {
  if (!shaPattern.test(revision)) throw new Error("Invalid diagnostic SHA");
  let consumed = false;

  // This listener must remain behind the existing private Scaleway IAM ingress.
  return createServer(async (request, response) => {
    const send = (status, outcome) => {
      response.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(JSON.stringify({ revision, outcome }));
    };

    if (request.method === "GET" && request.url === "/health")
      return send(200, "ready");
    if (request.url !== path) return send(404, "not_found");
    if (request.method !== "POST") {
      response.setHeader("allow", "POST");
      return send(405, "method_not_allowed");
    }
    if (
      request.headers["transfer-encoding"] !== undefined ||
      ![undefined, "0"].includes(request.headers["content-length"])
    )
      return send(400, "unexpected_body");
    if (request.headers["x-release-sha"] !== revision)
      return send(412, "revision_mismatch");
    if (consumed) return send(409, "already_attempted");
    consumed = true;

    let client;
    let detail;
    let timer;
    const deadline = new Promise((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    const check = probeDatabase(
      env,
      (config) => (client = makeClient(config)),
      (line) => (detail = line),
    ).then(
      (passed) => (passed ? "passed" : "failed"),
      () => "failed",
    );
    const outcome = await Promise.race([check, deadline]);
    clearTimeout(timer);
    if (outcome === "timeout") {
      // pg ends/destroys the connection; PostgreSQL discards any open transaction.
      // Do not await cleanup beyond the response deadline or emit a late result.
      void Promise.resolve()
        .then(() => client?.end())
        .catch(() => {});
    }
    report(
      `Worker DB check (${revision}): ${outcome}${outcome !== "timeout" && detail ? `; ${detail}` : ""}`,
    );
    return send(
      outcome === "passed" ? 200 : outcome === "timeout" ? 504 : 503,
      outcome,
    );
  });
}

if (import.meta.main) {
  const { Client } = (await import("pg")).default;
  const revision = readFileSync(
    new URL("./release-sha", import.meta.url),
    "utf8",
  );
  createWorkerDbCheckServer({
    revision,
    makeClient: (config) => new Client(config),
  }).listen(Number(process.env.PORT ?? 8080), "0.0.0.0");
}
