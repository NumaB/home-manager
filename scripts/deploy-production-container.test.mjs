import assert from "node:assert/strict";
import { test } from "node:test";
import {
  containerSettings,
  defaultOrigin,
  deployContainer,
  productionConfig,
  verifyWorkerIngress,
} from "./deploy-production-container.mjs";
import { recoveryImage } from "./production-recovery-release.mjs";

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
  RELEASE_SHA: sha,
  GITHUB_RUN_ID: "5",
  RELEASE_IMAGE: `rg.fr-par.scw.cloud/doz-manager-production/migration:${sha}-5`,
  DELIVERY_MODE: "bootstrap",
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
  name: "doz-manager-migrations",
  status: "ready",
  image: env.RELEASE_IMAGE,
  privacy: "private",
  https_connections_only: true,
  default_public_endpoint_enabled: true,
  private_network_id: privateNetwork,
  public_endpoint: endpoint,
};
const empty = { containers: [], total_count: 0 };
const setup = {
  ...ready,
  image: `rg.fr-par.scw.cloud/doz-manager-production/setup:${sha}-4`,
};
const listing = (container) => ({ containers: [container], total_count: 1 });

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

test("only the migration worker gets the tested memory and CPU tier", () => {
  for (const [role, expectedBytes, expectedCpu] of [
    ["migration", 512_000_000, 250],
    ["api", 134_217_728, 100],
    ["web", 134_217_728, 100],
  ]) {
    const { spec } = containerSettings(role, config, {
      ...env,
      RELEASE_IMAGE: env.RELEASE_IMAGE.replace("/migration:", `/${role}:`),
    });
    assert.equal(spec.memory_limit_bytes, expectedBytes, role);
    assert.equal(spec.mvcpu_limit, expectedCpu, role);
  }
});

test("first delivery updates the private setup container without sending secrets", async () => {
  const { calls, request } = mock([
    namespace,
    listing(setup),
    { id: containerId },
    ready,
  ]);
  assert.equal((await deploy(request)).status, "ready");
  assert.deepEqual(
    calls.map((call) => call.method),
    ["GET", "GET", "PATCH", "GET"],
  );
  const payload = calls[2].body;
  assert.equal(payload.memory_limit_bytes, 512_000_000);
  assert.equal(payload.mvcpu_limit, 250);
  assert.equal(payload.privacy, "private");
  assert.equal(payload.https_connection_only, true);
  assert.equal("https_connections_only" in payload, false);
  assert.equal(payload.enable_private_endpoint, false);
  assert.equal(payload.private_network_id, privateNetwork);
  assert.equal("secret_environment_variables" in payload, false);
});

test("recovery replaces only the interrupted worker image and requires HTTPS after the update", async () => {
  const recovery = productionConfig({
    ...env,
    DELIVERY_MODE: "resume-bootstrap",
  });
  const interrupted = {
    ...ready,
    image:
      "rg.fr-par.scw.cloud/doz-manager-production/migration:0ae59796d110ca1da6528687027000dce127ef9c-51142199589",
    https_connections_only: false,
  };
  const { calls, request } = mock([
    namespace,
    listing(interrupted),
    { id: containerId },
    ready,
  ]);
  assert.equal((await deploy(request, recovery)).image, env.RELEASE_IMAGE);
  assert.deepEqual(
    calls.map(({ method }) => method),
    ["GET", "GET", "PATCH", "GET"],
  );
  assert.equal(calls[2].body.https_connection_only, true);
  const stillHttp = mock([
    namespace,
    listing(interrupted),
    { id: containerId },
    { ...ready, https_connections_only: false },
  ]);
  await assert.rejects(
    deploy(stillHttp.request, recovery),
    /unexpected network or privacy settings/,
  );
  for (const invalid of [
    setup,
    ready,
    { ...interrupted, privacy: "public" },
    { ...interrupted, private_network_id: null },
  ]) {
    const rejected = mock([namespace, listing(invalid)]);
    await assert.rejects(
      deploy(rejected.request, recovery),
      /recovery requires|unexpected visibility|unexpected worker network/,
    );
    assert.deepEqual(
      rejected.calls.map(({ method }) => method),
      ["GET", "GET"],
    );
  }
});

test("recovery accepts only the exact private setup image for API and web", async () => {
  const recovery = productionConfig({
    ...env,
    DELIVERY_MODE: "resume-bootstrap",
  });
  const appNs = {
    ...namespace,
    id: appNamespace,
    name: "doz-manager-production",
  };
  for (const role of ["api", "web"]) {
    const app = {
      ...setup,
      name: `doz-manager-${role}`,
      namespace_id: appNamespace,
      image:
        "rg.fr-par.scw.cloud/doz-manager-production/setup:56c347c14efccde17d7bcc29e6a9e07cce29d142-49656014366",
    };
    const vars = {
      ...env,
      RELEASE_IMAGE: env.RELEASE_IMAGE.replace("/migration:", `/${role}:`),
    };
    const valid = mock([appNs, listing(app)]);
    await deployContainer(
      role,
      recovery,
      vars,
      valid.request,
      async () => {},
      true,
    );
    assert.deepEqual(
      valid.calls.map(({ method }) => method),
      ["GET", "GET"],
    );
    const rejected = mock([appNs, listing({ ...app, image: setup.image })]);
    await assert.rejects(
      deployContainer(role, recovery, vars, rejected.request),
      /exact image/,
    );
    assert.deepEqual(
      rejected.calls.map(({ method }) => method),
      ["GET", "GET"],
    );
  }
});

test("post-worker recovery refuses any worker write and any unpinned app image", async () => {
  const recovery = productionConfig({
    ...env,
    DELIVERY_MODE: "resume-after-worker",
  });
  const { calls, request } = mock([]);
  await assert.rejects(
    deploy(request, recovery),
    /must not redeploy the worker/,
  );
  await assert.rejects(
    deployContainer(
      "api",
      recovery,
      { ...env, RELEASE_IMAGE: recoveryImage("web") },
      request,
    ),
    /pinned release image and role/,
  );
  assert.equal(calls.length, 0);
});

test("post-worker recovery rereads exact private setup targets before a pinned app update", async () => {
  const recovery = productionConfig({
    ...env,
    DELIVERY_MODE: "resume-after-worker",
  });
  const appNs = {
    ...namespace,
    id: appNamespace,
    name: "doz-manager-production",
  };
  for (const role of ["api", "web"]) {
    const existing = {
      ...setup,
      name: `doz-manager-${role}`,
      namespace_id: appNamespace,
      image:
        "rg.fr-par.scw.cloud/doz-manager-production/setup:56c347c14efccde17d7bcc29e6a9e07cce29d142-49656014366",
    };
    const vars = { ...env, RELEASE_IMAGE: recoveryImage(role) };
    const valid = mock([appNs, listing(existing), existing]);
    await deployContainer(role, recovery, vars, valid.request, undefined, true);
    assert.deepEqual(
      valid.calls.map(({ method }) => method),
      ["GET", "GET", "GET"],
    );
    const moved = mock([
      appNs,
      listing(existing),
      { ...existing, image: recoveryImage(role) },
    ]);
    await assert.rejects(
      deployContainer(role, recovery, vars, moved.request),
      /unexpected setup container/,
    );
    assert.ok(moved.calls.every(({ method }) => method === "GET"));
    const deployed = {
      ...existing,
      privacy: "public",
      image: recoveryImage(role),
      private_network_id: role === "api" ? privateNetwork : null,
    };
    const update = mock([
      appNs,
      listing(existing),
      existing,
      { id: existing.id },
      deployed,
    ]);
    await deployContainer(role, recovery, vars, update.request);
    assert.deepEqual(
      update.calls.map(({ method }) => method),
      ["GET", "GET", "GET", "PATCH", "GET"],
    );
    assert.equal(update.calls[3].body.image, recoveryImage(role));
    assert.equal("secret_environment_variables" in update.calls[3].body, false);
  }
});

test("target preflight checks the setup container using only reads", async () => {
  const { calls, request } = mock([namespace, listing(setup)]);
  await deployContainer(
    "migration",
    config,
    env,
    request,
    async () => {},
    true,
  );
  assert.deepEqual(
    calls.map(({ method }) => method),
    ["GET", "GET"],
  );
  assert.equal(
    new URL(calls[1].url).searchParams.get("name"),
    "doz-manager-migrations",
  );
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

test("wrong namespace and missing setup container fail before writes", async () => {
  const mismatch = mock([{ ...namespace, project_id: appNamespace }]);
  await assert.rejects(
    deploy(mismatch.request),
    /namespace or project mismatch/,
  );
  const missing = mock([namespace, empty]);
  await assert.rejects(deploy(missing.request), /create the container/);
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
  await assert.rejects(
    deploy(same.request, { ...config, bootstrap: false }),
    /commit is already configured/,
  );
});

test("bootstrap refuses a public setup container and release refuses a setup image", async () => {
  const publicSetup = mock([
    namespace,
    listing({ ...setup, privacy: "public" }),
  ]);
  await assert.rejects(deploy(publicSetup.request), /unexpected visibility/);
  const nonBootstrap = mock([namespace, listing(setup)]);
  await assert.rejects(
    deploy(nonBootstrap.request, { ...config, bootstrap: false }),
    /previously deployed release/,
  );
  assert.ok(
    [...publicSetup.calls, ...nonBootstrap.calls].every(
      (call) => call.method === "GET",
    ),
  );
});

test("readiness fails closed if provider reports a worker private ingress", async () => {
  const { request } = mock([
    namespace,
    listing(setup),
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
