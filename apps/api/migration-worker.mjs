import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
export const migrationTimeoutMs = 15 * 60_000;
const shaPattern = /^[a-f0-9]{40}$/;

export function runMigration({ timeoutMs = migrationTimeoutMs } = {}) {
  const prisma = join(
    dirname(require.resolve("prisma/package.json")),
    "build/index.js",
  );
  const env = { ...process.env };
  // Keep Prisma's PostgreSQL advisory lock enabled across worker instances.
  delete env.PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK;

  return new Promise((resolve) => {
    // The Linux container uses a separate process group so the timeout also
    // terminates Prisma's subprocesses. Never expose raw Prisma output.
    const child = spawn(process.execPath, [prisma, "migrate", "deploy"], {
      env,
      detached: true,
      stdio: "ignore",
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH")
          console.error("migration: termination unconfirmed");
      }
    }, timeoutMs);

    child.once("error", () => {
      clearTimeout(timer);
      resolve("failed");
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      resolve(
        timedOut || signal ? "unknown" : code === 0 ? "succeeded" : "failed",
      );
    });
  });
}

export function createMigrationServer({ revision, migrate = runMigration }) {
  if (!shaPattern.test(revision)) throw new Error("Invalid release SHA");
  let running = false;

  return createServer(async (request, response) => {
    const send = (status, outcome) => {
      response.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(JSON.stringify({ revision, outcome }));
    };

    if (request.url === "/health" && request.method === "GET")
      return send(200, "ready");
    if (request.url !== "/migrate") return send(404, "not_found");
    if (request.method !== "POST") {
      response.setHeader("allow", "POST");
      return send(405, "method_not_allowed");
    }
    if (
      request.headers["transfer-encoding"] !== undefined ||
      ![undefined, "0"].includes(request.headers["content-length"])
    ) {
      return send(400, "unexpected_body");
    }
    if (request.headers["x-release-sha"] !== revision)
      return send(412, "revision_mismatch");
    if (running) return send(409, "busy");

    running = true;
    console.info(`migration: started (${revision})`);
    let outcome;
    try {
      // A client disconnect does not cancel this operation or release the guard.
      outcome = await migrate();
    } catch {
      outcome = "unknown";
    } finally {
      running = false;
    }
    console.info(`migration: ${outcome} (${revision})`);
    return send(
      outcome === "succeeded" ? 200 : outcome === "unknown" ? 504 : 500,
      outcome,
    );
  });
}

if (import.meta.main) {
  // This service must run behind Scaleway's private IAM ingress. The application
  // does not authenticate X-Auth-Token itself; never expose it through public ingress.
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const revision = readFileSync(
    new URL("./release-sha", import.meta.url),
    "utf8",
  );
  createMigrationServer({ revision }).listen(
    Number(process.env.PORT ?? 8080),
    "0.0.0.0",
  );
}
