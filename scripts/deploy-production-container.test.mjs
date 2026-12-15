import assert from "node:assert/strict";
import { test } from "node:test";
import {
  containerSettings,
  defaultOrigin,
  deployContainer,
  productionConfig,
  verifyWorkerIngress,
} from "./deploy-production-container.mjs";

const ids = Array.from(
  { length: 5 },
  (_, i) => `00000000-0000-0000-0000-00000000000${i}`,
);
const [projectId, appNamespace, workerNamespace, privateNetwork, containerId] =
  ids;
const sha = "a".repeat(40);
const endpoint = "worker.fnc.fr-par.scw.cloud";
const env = {
  SCW_PROJECT_ID: projectId,
  SCW_APP_NAMESPACE_ID: appNamespace,
  SCW_WORKER_NAMESPACE_ID: workerNamespace,
  SCW_PRIVATE_NETWORK_ID: privateNetwork,
  SCW_DEPLOY_SECRET_KEY: "test-deploy-key",
  BOOTSTRAP_DATABASE_URL: "postgresql://placeholder/db",
  RELEASE_SHA: sha,
  GITHUB_RUN_ID: "5",
  RELEASE_IMAGE: `rg.fr-par.scw.cloud/doz-manager-production/migration:${sha}-5`,
  BOOTSTRAP: "true",
};
const config = productionConfig(env);
const namespace = {
  id: workerNamespace,
  name: "doz-manager-production-migrations",
  project_id: projectId,
};
const ready = {
  id: containerId,
  namespace_id: workerNamespace,
  name: "doz-manager-migration",
  status: "ready",
  image: env.RELEASE_IMAGE,
  privacy: "private",
  https_connections_only: true,
  default_public_endpoint_enabled: true,
  private_network_id: privateNetwork,
  public_endpoint: endpoint,
};
const empty = { containers: [], total_count: 0 };

function mock(responses) {
  const calls = [];
  async function request(url, init) {
    calls.push({
      url,
      method: init.method,
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    assert.ok(responses.length, "No unexpected HTTP calls");
    return Response.json(responses.shift());
  }
  return { calls, request };
}

const deploy = (request, options = config, vars = env) =>
  deployContainer("migration", options, vars, request, async () => {});

test("configuration requires distinct UUIDs and a release-specific image", () => {
  assert.throws(
    () => productionConfig({ ...env, SCW_WORKER_NAMESPACE_ID: appNamespace }),
    /distinct/,
  );
  assert.throws(
    () =>
      containerSettings("migration", config, {
        ...env,
        RELEASE_IMAGE: env.RELEASE_IMAGE.replace("migration", "api"),
      }),
    /expected release/,
  );
});

test("first deployment creates the worker privately with only the database secret", async () => {
  const { calls, request } = mock([
    namespace,
    empty,
    { id: containerId },
    ready,
  ]);
  assert.equal((await deploy(request)).status, "ready");
  assert.deepEqual(
    calls.map((call) => call.method),
    ["GET", "GET", "POST", "GET"],
  );
  const payload = calls[2].body;
  assert.equal(payload.privacy, "private");
  assert.equal(payload.enable_private_endpoint, false);
  assert.equal(payload.private_network_id, privateNetwork);
  assert.deepEqual(payload.secret_environment_variables, {
    DATABASE_URL: env.BOOTSTRAP_DATABASE_URL,
  });
});

test("update changes the image without passing runtime secrets", async () => {
  const old = { ...ready, image: ready.image.replace(sha, "b".repeat(40)) };
  const { calls, request } = mock([
    namespace,
    { containers: [old], total_count: 1 },
    { id: containerId },
    { ...ready, status: "updating" },
    ready,
  ]);
  await deploy(request, { ...config, bootstrap: false });
  assert.equal(calls[2].method, "PATCH");
  assert.equal(calls[2].body.image, env.RELEASE_IMAGE);
  assert.equal("secret_environment_variables" in calls[2].body, false);
});

test("wrong namespace and missing bootstrap fail before container writes", async () => {
  const mismatch = mock([{ ...namespace, project_id: appNamespace }]);
  await assert.rejects(
    deploy(mismatch.request),
    /namespace or project mismatch/,
  );
  const missing = mock([namespace, empty]);
  await assert.rejects(
    deploy(missing.request, { ...config, bootstrap: false }),
    /container missing/,
  );
  assert.ok(
    [...mismatch.calls, ...missing.calls].every(
      (call) => call.method === "GET",
    ),
  );
});

test("same commit cannot redeploy the worker even under a different run ID", async () => {
  const same = mock([
    namespace,
    { containers: [{ ...ready, image: `${ready.image}1` }], total_count: 1 },
  ]);
  await assert.rejects(deploy(same.request), /commit is already configured/);
});

test("readiness fails closed if provider reports a worker private ingress", async () => {
  const { request } = mock([
    namespace,
    empty,
    { id: containerId },
    { ...ready, private_endpoint: "internal" },
  ]);
  await assert.rejects(deploy(request), /network or privacy/);
});

test("worker ingress requires HTTP 403 both without and with an unrelated key", async () => {
  const seen = [];
  const request = async (url, options) => {
    seen.push({ url, headers: options.headers });
    return new Response(null, { status: 403 });
  };
  assert.equal(
    await verifyWorkerIngress(endpoint, env.SCW_DEPLOY_SECRET_KEY, request),
    `https://${endpoint}`,
  );
  assert.deepEqual(
    seen.map((call) => call.headers),
    [{}, { "X-Auth-Token": env.SCW_DEPLOY_SECRET_KEY }],
  );
  await assert.rejects(
    verifyWorkerIngress(
      endpoint,
      "test",
      async () => new Response(null, { status: 200 }),
    ),
    /Migration blocked/,
  );
});

test("default endpoint validation rejects untrusted hosts, redirects by URL, and credentials", () => {
  assert.throws(() =>
    defaultOrigin("https://a.fnc.fr-par.scw.cloud.example.org"),
  );
  assert.throws(() => defaultOrigin("http://worker.fnc.fr-par.scw.cloud"));
  assert.throws(() =>
    defaultOrigin("https://user@worker.fnc.fr-par.scw.cloud"),
  );
  assert.throws(() =>
    defaultOrigin("https://worker.fnc.fr-par.scw.cloud/path"),
  );
});
