import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmMigration } from "./invoke-migration-worker.mjs";

const revision = "a".repeat(40);
const origin = "https://worker.example.invalid";
const token = "iam-test-placeholder";
const ready = () => Response.json({ revision, outcome: "ready" });

test("caller checks the deployed revision before sending exactly one migration request", async () => {
  const calls = [];
  await confirmMigration({
    origin,
    revision,
    token,
    fetchResponse: async (url, options) => {
      calls.push([url.pathname, options.method]);
      assert.equal(options.headers["X-Auth-Token"], token);
      assert.equal(options.headers["X-Release-Sha"], revision);
      assert.equal(options.redirect, "error");
      assert.equal(options.body, undefined);
      return options.method === "GET"
        ? ready()
        : Response.json({ revision, outcome: "succeeded" });
    },
  });
  assert.deepEqual(calls, [
    ["/health", "GET"],
    ["/migrate", "POST"],
  ]);
});

test("caller refuses a non-HTTPS origin and does not POST to a stale revision", async () => {
  let calls = 0;
  const fetchResponse = async () => {
    calls++;
    return Response.json({ revision: "b".repeat(40), outcome: "ready" });
  };
  await assert.rejects(
    confirmMigration({
      origin: "http://worker.example.invalid",
      revision,
      token,
      fetchResponse,
    }),
    /HTTPS/,
  );
  assert.equal(calls, 0);
  await assert.rejects(
    confirmMigration({ origin, revision, token, fetchResponse }),
    /Aucun POST/,
  );
  assert.equal(calls, 1);
});

for (const [label, reply] of [
  ["failure", () => new Response(null, { status: 500 })],
  ["busy", () => new Response(null, { status: 409 })],
  ["ambiguous", () => new Response(null, { status: 504 })],
  ["invalid JSON", () => new Response("not JSON")],
  [
    "wrong revision",
    () => Response.json({ revision: "b".repeat(40), outcome: "succeeded" }),
  ],
  [
    "connection error",
    () => {
      throw new Error("connection reset");
    },
  ],
  [
    "timeout",
    (signal) =>
      new Promise((_, reject) => {
        const timer = setTimeout(
          () => reject(new Error("missing abort")),
          1000,
        );
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(signal.reason);
          },
          { once: true },
        );
      }),
  ],
]) {
  test(`caller blocks the release without retry after ${label}`, async () => {
    let posts = 0;
    await assert.rejects(
      confirmMigration({
        origin,
        revision,
        token,
        timeoutMs: 10,
        fetchResponse: async (_url, options) => {
          if (options.method === "GET") return ready();
          posts++;
          return reply(options.signal);
        },
      }),
      /succès non confirmé/,
    );
    assert.equal(posts, 1);
  });
}
