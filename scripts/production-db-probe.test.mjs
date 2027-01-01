import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rootCertificates } from "node:tls";
import { probeDatabase } from "./production-db-probe.mjs";

const ca = rootCertificates.slice(0, 2).join("\n");
const env = {
  DATABASE_URL:
    "postgresql://doz_manager:fake%40secret@private.example:5420/doz_manager?schema=public&sslmode=disable&host=untrusted.example",
  POSTGRES_CA_BASE64: Buffer.from(ca).toString("base64"),
};
const row = {
  expected_database: true,
  expected_role: true,
  database_connect: true,
  schema_usage: true,
  schema_create: true,
};

function fake({ result = row, connectError, queryError } = {}) {
  const calls = [];
  const logs = [];
  let config;
  const run = (vars = env) =>
    probeDatabase(
      vars,
      (options) => {
        config = options;
        return {
          on() {},
          async connect() {
            calls.push("connect");
            if (connectError) throw connectError;
          },
          async query(sql) {
            calls.push(
              sql === "BEGIN READ ONLY" || sql === "ROLLBACK" ? sql : "SELECT",
            );
            if (sql.startsWith("SELECT")) {
              if (queryError) throw queryError;
              assert.match(sql, /has_database_privilege.*CONNECT/);
              assert.match(sql, /has_schema_privilege/);
              return { rows: [result] };
            }
            assert.ok(["BEGIN READ ONLY", "ROLLBACK"].includes(sql));
          },
          async end() {
            calls.push("end");
          },
        };
      },
      (line) => logs.push(line),
    );
  return {
    run,
    calls,
    logs,
    get config() {
      return config;
    },
  };
}

test("only a read-only transaction is sent; trusted TLS and URL authority are pinned", async () => {
  const probe = fake();
  assert.equal(await probe.run(), true);
  assert.deepEqual(probe.calls, [
    "connect",
    "BEGIN READ ONLY",
    "SELECT",
    "ROLLBACK",
    "end",
  ]);
  assert.equal(probe.config.host, "private.example");
  assert.equal(probe.config.port, 5420);
  assert.equal(probe.config.password, "fake@secret");
  assert.deepEqual(probe.config.ssl, { rejectUnauthorized: true, ca });
  assert.deepEqual(probe.logs, [
    "Database probe: expected database=true; expected role=true; database CONNECT=true; schema USAGE=true; schema CREATE=true",
  ]);
});

test("rejects missing credentials, CA, or unexpected database, role or schema before connecting", async () => {
  for (const [vars, issues] of [
    [{}, "DATABASE_URL_MISSING, POSTGRES_CA_BASE64_MISSING"],
    [{ ...env, DATABASE_URL: " " }, "DATABASE_URL_MISSING"],
    [{ ...env, POSTGRES_CA_BASE64: "" }, "POSTGRES_CA_BASE64_MISSING"],
    [{ ...env, POSTGRES_CA_BASE64: "invalid" }, "POSTGRES_CA_BASE64_INVALID"],
    [
      {
        ...env,
        POSTGRES_CA_BASE64: Buffer.from(
          "-----BEGIN CERTIFICATE-----\ninvalid\n-----END CERTIFICATE-----",
        ).toString("base64"),
      },
      "POSTGRES_CA_BASE64_INVALID",
    ],
    [
      {
        DATABASE_URL: "unknown://sensitive.example",
        POSTGRES_CA_BASE64: "invalid",
      },
      "DATABASE_URL_INVALID, POSTGRES_CA_BASE64_INVALID",
    ],
    ...["/other", "/doz_manager?schema=other"].map((part) => [
      {
        ...env,
        DATABASE_URL: `postgresql://doz_manager:secret@private.example${part}`,
      },
      "DATABASE_URL_INVALID",
    ]),
    [
      {
        ...env,
        DATABASE_URL: env.DATABASE_URL.replace("//doz_manager:", "//other:"),
      },
      "DATABASE_URL_INVALID",
    ],
    [
      { ...env, DATABASE_URL: env.DATABASE_URL.replace("%40", "%ZZ") },
      "DATABASE_URL_INVALID",
    ],
  ]) {
    const probe = fake();
    assert.equal(await probe.run(vars), false);
    assert.equal(probe.config, undefined);
    assert.deepEqual(probe.calls, []);
    assert.deepEqual(probe.logs, [`Database probe: configuration (${issues})`]);
  }
});

test("missing privileges report only a boolean; failed queries roll back", async () => {
  const denied = fake({
    result: { ...row, database_connect: false, schema_create: false },
  });
  assert.equal(await denied.run(), false);
  assert.match(denied.logs[0], /database CONNECT=false;.*schema CREATE=false$/);
  const broken = fake({
    queryError: Object.assign(new Error(env.DATABASE_URL), { code: "42501" }),
  });
  assert.equal(await broken.run(), false);
  assert.deepEqual(broken.calls, [
    "connect",
    "BEGIN READ ONLY",
    "SELECT",
    "ROLLBACK",
    "end",
  ]);
  assert.deepEqual(broken.logs, ["Database probe: failed (permission)"]);
});

test("connection failures only log a fixed category", async () => {
  for (const [code, category] of [
    ["ENOTFOUND", "network"],
    ["28P01", "authentication"],
    ["ERR_TLS_CERT_ALTNAME_INVALID", "tls"],
    ["42501", "permission"],
    ["3D000", "database-or-schema"],
    [env.DATABASE_URL, "connection-or-query"],
  ]) {
    const probe = fake({
      connectError: Object.assign(new Error(env.DATABASE_URL), { code }),
    });
    assert.equal(await probe.run(), false);
    assert.deepEqual(probe.calls, ["connect", "end"]);
    assert.deepEqual(probe.logs, [`Database probe: failed (${category})`]);
  }
});

test("diagnostic image copies only the probe and never starts Prisma", () => {
  const dockerfile = readFileSync(
    new URL("./production-db-probe.Dockerfile", import.meta.url),
    "utf8",
  );
  assert.match(dockerfile, /^COPY scripts\/production-db-probe\.mjs \.\/$/m);
  assert.match(dockerfile, /^CMD \["node", "production-db-probe\.mjs"\]$/m);
  assert.doesNotMatch(dockerfile, /prisma|migrate/i);
});
