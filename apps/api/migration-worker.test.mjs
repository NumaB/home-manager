import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { createMigrationServer } from "./migration-worker.mjs";

const revision = "a".repeat(40);

async function start(t, migrate) {
  const server = createMigrationServer({ revision, migrate });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  return (path, options) => fetch(`${origin}${path}`, options);
}

const post = { method: "POST", headers: { "X-Release-Sha": revision } };

test("worker only accepts a bodyless POST for its own revision", async (t) => {
  let runs = 0;
  const request = await start(t, async () => {
    runs++;
    return "succeeded";
  });
  const health = await request("/health");
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { revision, outcome: "ready" });
  assert.equal((await request("/migrate")).status, 405);
  assert.equal((await request("/migrate?target=test", post)).status, 404);
  assert.equal(
    (await request("/migrate", { ...post, body: "{}" })).status,
    400,
  );
  assert.equal((await request("/migrate", { method: "POST" })).status, 412);
  assert.equal(runs, 0);
  const result = await request("/migrate", post);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { revision, outcome: "succeeded" });
  assert.equal(runs, 1);
});

test("worker rejects overlapping requests and returns failures without details", async (t) => {
  const { promise: started, resolve: markStarted } = Promise.withResolvers();
  const { promise: finished, resolve: finish } = Promise.withResolvers();
  const request = await start(t, () => {
    markStarted();
    return finished;
  });
  const first = request("/migrate", post);
  await started;
  try {
    const second = await request("/migrate", post);
    assert.equal(second.status, 409);
    assert.deepEqual(await second.json(), { revision, outcome: "busy" });
  } finally {
    finish("failed");
  }
  const failure = await first;
  assert.equal(failure.status, 500);
  assert.deepEqual(await failure.json(), { revision, outcome: "failed" });
});

test("unexpected execution error is reported as unknown without leaking details", async (t) => {
  const request = await start(t, async () => {
    throw new Error("internal details");
  });
  const result = await request("/migrate", post);
  assert.equal(result.status, 504);
  assert.deepEqual(await result.json(), { revision, outcome: "unknown" });
});
