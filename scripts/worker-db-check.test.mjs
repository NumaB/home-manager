import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rootCertificates } from "node:tls";
import { createWorkerDbCheckServer } from "./worker-db-check.mjs";

const revision = "a".repeat(40);
const env = {
  DATABASE_URL:
    "postgresql://doz_manager:fake%40secret@private.example/doz_manager",
  POSTGRES_CA_BASE64: Buffer.from(rootCertificates[0]).toString("base64"),
};
const headers = { "x-release-sha": revision };

async function start(t, { makeClient, ...options } = {}) {
  const logs = [];
  let connections = 0;
  const server = createWorkerDbCheckServer({
    revision,
    env,
    report: (line) => logs.push(line),
    makeClient(config) {
      connections++;
      return makeClient(config);
    },
    ...options,
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return {
    logs,
    get connections() {
      return connections;
    },
    async request(path, options) {
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}${path}`,
        options,
      );
      return [response.status, await response.json()];
    },
  };
}

const trigger = { method: "POST", headers };
const path = "/diagnostics/db";
const expected = (status, outcome) => [status, { revision, outcome }];

test("health, migration, wrong method, wrong revision and request bodies never connect", async (t) => {
  const check = await start(t);
  assert.deepEqual(await check.request("/health"), expected(200, "ready"));
  assert.deepEqual(
    await check.request("/migrate", trigger),
    expected(404, "not_found"),
  );
  assert.deepEqual(
    await check.request(path),
    expected(405, "method_not_allowed"),
  );
  assert.deepEqual(
    await check.request(path, { method: "POST" }),
    expected(412, "revision_mismatch"),
  );
  assert.deepEqual(
    await check.request(path, { ...trigger, body: "unexpected" }),
    expected(400, "unexpected_body"),
  );
  assert.equal(check.connections, 0);
  assert.deepEqual(check.logs, []);
});

test("only one valid request per process reaches PostgreSQL, including concurrent calls", async (t) => {
  const calls = [];
  const check = await start(t, {
    makeClient: (config) => ({
      on() {},
      async connect() {
        assert.equal(config.password, "fake@secret");
        assert.equal(config.ssl.rejectUnauthorized, true);
      },
      async query(sql) {
        calls.push(sql);
        if (sql.startsWith("SELECT")) {
          return {
            rows: [
              {
                expected_database: true,
                expected_role: true,
                database_connect: true,
                schema_usage: true,
                schema_create: true,
              },
            ],
          };
        }
      },
      async end() {
        calls.push("end");
      },
    }),
  });
  const results = await Promise.all([
    check.request(path, trigger),
    check.request(path, trigger),
  ]);
  assert.deepEqual(
    results.sort(([a], [b]) => a - b),
    [expected(200, "passed"), expected(409, "already_attempted")],
  );
  assert.equal(check.connections, 1);
  assert.equal(calls.length, 4);
  assert.equal(calls[0], "BEGIN READ ONLY");
  assert.match(calls[1], /^SELECT /);
  assert.deepEqual(calls.slice(2), ["ROLLBACK", "end"]);
  assert.match(check.logs.join(), /database CONNECT=true/);
});

test("a TLS or configuration error has a fixed response and never prints connection details", async (t) => {
  for (const [options, category] of [
    [
      { env: {} },
      "configuration (DATABASE_URL_MISSING, POSTGRES_CA_BASE64_MISSING)",
    ],
    [
      {
        makeClient: () => {
          throw Object.assign(new Error(env.DATABASE_URL), {
            code: "ERR_TLS_CERT_ALTNAME_INVALID",
          });
        },
      },
      "failed (tls)",
    ],
  ]) {
    const check = await start(t, options);
    assert.deepEqual(
      await check.request(path, trigger),
      expected(503, "failed"),
    );
    assert.deepEqual(
      await check.request(path, trigger),
      expected(409, "already_attempted"),
    );
    assert.deepEqual(check.logs, [
      `Worker DB check (${revision}): failed; Database probe: ${category}`,
    ]);
  }
});

test("a stuck connection times out, is closed and cannot emit a late result", async (t) => {
  let ended = 0;
  let rejectConnect;
  const check = await start(t, {
    timeoutMs: 25,
    makeClient: () => ({
      on() {},
      connect: () =>
        new Promise((_, reject) => {
          rejectConnect = reject;
        }),
      async end() {
        ended++;
      },
    }),
  });
  assert.deepEqual(
    await check.request(path, trigger),
    expected(504, "timeout"),
  );
  assert.ok(ended > 0);
  rejectConnect(new Error(env.DATABASE_URL));
  assert.deepEqual(
    await check.request(path, trigger),
    expected(409, "already_attempted"),
  );
  assert.deepEqual(check.logs, [`Worker DB check (${revision}): timeout`]);
});

test("the worker diagnostic image only copies the probe and the private HTTP wrapper", () => {
  const dockerfile = readFileSync(
    new URL("./worker-db-check.Dockerfile", import.meta.url),
    "utf8",
  );
  assert.match(
    dockerfile,
    /^COPY scripts\/production-db-probe\.mjs scripts\/worker-db-check\.mjs \.\/$/m,
  );
  assert.match(dockerfile, /^CMD \["node", "worker-db-check\.mjs"\]$/m);
  assert.doesNotMatch(dockerfile, /prisma|migrate/i);
});
