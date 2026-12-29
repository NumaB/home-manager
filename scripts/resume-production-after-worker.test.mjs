import assert from "node:assert/strict";
import test from "node:test";
import {
  recoveryDigests,
  recoveryImage,
  recoverySha,
} from "./production-recovery-release.mjs";
import {
  migrateOnExistingWorker,
  verifyRecoveryDigests,
} from "./resume-production-after-worker.mjs";

const env = {
  SCW_PROJECT_ID: "10000000-0000-4000-8000-000000000000",
  SCW_WORKER_NAMESPACE_ID: "20000000-0000-4000-8000-000000000000",
  SCW_PRIVATE_NETWORK_ID: "30000000-0000-4000-8000-000000000000",
  SCW_DEPLOY_SECRET_KEY: "fake-deployment-key",
  MIGRATION_WORKER_IAM_TOKEN: "fake-invocation-key",
};
const id = "40000000-0000-4000-8000-000000000000";
const origin = "https://worker.fnc.fr-par.scw.cloud";
const namespace = {
  id: env.SCW_WORKER_NAMESPACE_ID,
  name: "doz-manager-production-migrations",
  project_id: env.SCW_PROJECT_ID,
};
const worker = {
  id,
  name: "doz-manager-migrations",
  namespace_id: namespace.id,
  image: recoveryImage("migration"),
  status: "ready",
  privacy: "private",
  https_connections_only: true,
  default_public_endpoint_enabled: true,
  private_network_id: env.SCW_PRIVATE_NETWORK_ID,
  public_endpoint: origin,
};
const ready = { revision: recoverySha, outcome: "ready" };
const succeeded = { ...ready, outcome: "succeeded" };

function mock({
  overrides = {},
  firstDenial = 403,
  secondDenial = 403,
  health = ready,
  post = succeeded,
} = {}) {
  const calls = [];
  const replies = [
    () => Response.json(namespace),
    () => Response.json({ total_count: 1, containers: [worker] }),
    () => Response.json({ ...worker, ...overrides }),
    () => new Response(null, { status: firstDenial }),
    () => new Response(null, { status: secondDenial }),
    () => Response.json(health),
    () => {
      if (post instanceof Error) throw post;
      if (post instanceof Response) return post;
      return Response.json(post);
    },
  ];
  return {
    calls,
    request: async (input, options) => {
      const reply = replies[calls.length];
      calls.push({
        url: new URL(input),
        method: options.method ?? "GET",
        headers: options.headers,
        redirect: options.redirect,
      });
      assert.ok(reply, "no extra network request");
      return reply();
    },
  };
}

test("verify all three fixed image tags against top-level digests", async () => {
  const roles = ["migration", "api", "web"];
  const seen = [];
  const verified = await verifyRecoveryDigests(async (image) => {
    const role = roles[seen.length];
    seen.push(image);
    assert.equal(image, recoveryImage(role));
    return `Digest:    ${recoveryDigests[role]}\n\nManifests:\n  Digest: sha256:${"a".repeat(64)}\n`;
  });
  assert.deepEqual(
    verified,
    Object.fromEntries(roles.map((role) => [role, recoveryImage(role)])),
  );
});

test("missing, ambiguous, mismatched or unobservable digest stops recovery", async () => {
  const expected = `Digest: ${recoveryDigests.migration}`;
  for (const report of [
    "",
    `  ${expected}`,
    `${expected}\n${expected}`,
    `Digest: sha256:${"b".repeat(64)}`,
  ]) {
    await assert.rejects(
      verifyRecoveryDigests(async () => report),
      /digest not confirmed/,
    );
  }
  await assert.rejects(
    verifyRecoveryDigests(async () => {
      throw new Error("private registry details");
    }),
    { message: "migration: recovery image could not be inspected." },
  );
});

test("recovery reads the validated worker, checks both denials and sends exactly one migration to the pinned revision", async () => {
  const { calls, request } = mock();
  await migrateOnExistingWorker(env, request);
  assert.equal(calls.length, 7);
  for (const call of calls.slice(0, 3)) {
    assert.equal(call.url.origin, "https://api.scaleway.com");
    assert.equal(call.method, "GET");
    assert.deepEqual(call.headers, {
      "X-Auth-Token": env.SCW_DEPLOY_SECRET_KEY,
    });
  }
  const ingress = calls.slice(3);
  assert.deepEqual(
    ingress.map(({ url, method }) => [url.href, method]),
    [
      [`${origin}/health`, "GET"],
      [`${origin}/health`, "GET"],
      [`${origin}/health`, "GET"],
      [`${origin}/migrate`, "POST"],
    ],
  );
  assert.ok(ingress.every(({ redirect }) => redirect === "error"));
  const dedicated = {
    "X-Auth-Token": env.MIGRATION_WORKER_IAM_TOKEN,
    "X-Release-Sha": recoverySha,
  };
  assert.deepEqual(
    ingress.map(({ headers }) => headers),
    [{}, { "X-Auth-Token": env.SCW_DEPLOY_SECRET_KEY }, dedicated, dedicated],
  );
});

test("failed management or ingress guard never sends a migration", async () => {
  for (const options of [
    { overrides: { image: "unexpected" } },
    { overrides: { public_endpoint: "https://wrong.example" } },
    { overrides: { https_connections_only: false } },
    { firstDenial: 200 },
    { secondDenial: 200 },
    { health: { ...ready, revision: "wrong" } },
  ]) {
    const { calls, request } = mock(options);
    await assert.rejects(
      migrateOnExistingWorker(env, request),
      /Aucun POST envoyé|No migration sent/,
    );
    assert.ok(calls.every(({ method }) => method === "GET"));
  }
});

test("missing or shared invocation credentials fail before any request", async () => {
  for (const token of [undefined, env.SCW_DEPLOY_SECRET_KEY]) {
    const { calls, request } = mock();
    await assert.rejects(
      migrateOnExistingWorker(
        { ...env, MIGRATION_WORKER_IAM_TOKEN: token },
        request,
      ),
      /No migration sent/,
    );
    assert.equal(calls.length, 0);
  }
});

test("ambiguous or failed migration responses block delivery and never retry the POST", async () => {
  for (const post of [
    new Error("transport timeout"),
    new Response("not JSON"),
    new Response(null, { status: 504 }),
    { ...succeeded, outcome: "failed" },
    { ...succeeded, revision: "wrong" },
  ]) {
    const { calls, request } = mock({ post });
    await assert.rejects(
      migrateOnExistingWorker(env, request),
      /succès non confirmé/,
    );
    assert.equal(calls.filter(({ method }) => method === "POST").length, 1);
  }
});
