import { X509Certificate } from "node:crypto";
import { createServer } from "node:http";

const query = `SELECT pg_catalog.current_database() = 'doz_manager' AS expected_database,
  current_user = 'doz_manager' AS expected_role,
  pg_catalog.has_database_privilege(current_user, pg_catalog.current_database(), 'CONNECT') AS database_connect,
  pg_catalog.has_schema_privilege(current_user, 'public', 'USAGE') AS schema_usage,
  pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create`;

function failureCategory(error) {
  const code = typeof error?.code === "string" ? error.code : "";
  if (code === "28P01" || code === "28000") return "authentication";
  if (code === "42501") return "permission";
  if (code === "3D000" || code === "3F000") return "database-or-schema";
  if (/CERT|TLS|SSL|ERR_OSSL_PEM/.test(code)) return "tls";
  if (/^(ECONN|EHOST|ENET|ENOTFOUND|EAI_|ETIMEDOUT|08)/.test(code))
    return "network";
  return "connection-or-query";
}

function connectionOptions(value) {
  const url = new URL(value);
  if (
    !["postgresql:", "postgres:"].includes(url.protocol) ||
    !url.hostname ||
    url.hash ||
    decodeURIComponent(url.pathname) !== "/doz_manager" ||
    decodeURIComponent(url.username) !== "doz_manager" ||
    !url.password ||
    url.searchParams.getAll("schema").some((schema) => schema !== "public")
  )
    throw new Error();
  // Query parameters cannot override the destination, credentials or TLS.
  return {
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: Number(url.port || 5432),
    database: "doz_manager",
    user: "doz_manager",
    password: decodeURIComponent(url.password),
  };
}

function parseCa(value) {
  const encoded = value.replace(/\s/g, "");
  const bytes = Buffer.from(encoded, "base64");
  const canonical = bytes.toString("base64");
  if (encoded !== canonical && encoded !== canonical.replace(/=+$/, ""))
    throw new Error();
  const pem = bytes.toString("utf8");
  const certificate =
    /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;
  const blocks = pem.match(certificate);
  if (!blocks || pem.replace(certificate, "").trim()) throw new Error();
  for (const block of blocks) new X509Certificate(block);
  return pem;
}

function validate(value, name, parse, issues) {
  if (typeof value !== "string" || !value.trim()) {
    issues.push(`${name}_MISSING`);
    return;
  }
  try {
    return parse(value);
  } catch {
    issues.push(`${name}_INVALID`);
  }
}

export async function probeDatabase(env, makeClient, report = console.log) {
  const issues = [];
  const options = validate(
    env.DATABASE_URL,
    "DATABASE_URL",
    connectionOptions,
    issues,
  );
  const ca = validate(
    env.POSTGRES_CA_BASE64,
    "POSTGRES_CA_BASE64",
    parseCa,
    issues,
  );
  if (issues.length) {
    report(`Database probe: configuration (${issues.join(", ")})`);
    return false;
  }
  const config = {
    ...options,
    ssl: { rejectUnauthorized: true, ca },
    connectionTimeoutMillis: 5_000,
    query_timeout: 5_000,
    statement_timeout: 5_000,
  };

  let client;
  let inTransaction = false;
  try {
    client = makeClient(config);
    // Socket errors outside an active query can also contain sensitive details.
    client.on("error", () => {});
    await client.connect();
    await client.query("BEGIN READ ONLY");
    inTransaction = true;
    const {
      rows: [row],
    } = await client.query(query);
    inTransaction = false;
    await client.query("ROLLBACK");
    const checks = [
      row?.expected_database,
      row?.expected_role,
      row?.database_connect,
      row?.schema_usage,
      row?.schema_create,
    ].map((value) => value === true);
    report(
      `Database probe: expected database=${checks[0]}; expected role=${checks[1]}; database CONNECT=${checks[2]}; schema USAGE=${checks[3]}; schema CREATE=${checks[4]}`,
    );
    return checks.every(Boolean);
  } catch (error) {
    report(`Database probe: failed (${failureCategory(error)})`);
    return false;
  } finally {
    if (inTransaction) await client.query("ROLLBACK").catch(() => {});
    if (client) await client.end().catch(() => {});
  }
}

if (import.meta.main) {
  // Scaleway Containers require a listening process. This server never runs
  // database queries on request and returns no diagnostic data.
  createServer((_request, response) => {
    response.writeHead(404).end();
  }).listen(Number(process.env.PORT ?? 8080), "0.0.0.0", () => {
    void (async () => {
      try {
        const { Client } = (await import("pg")).default;
        await probeDatabase(process.env, (config) => new Client(config));
      } catch {
        console.log("Database probe: internal error");
      }
    })();
  });
}
