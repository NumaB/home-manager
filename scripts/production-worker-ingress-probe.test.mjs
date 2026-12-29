import assert from "node:assert/strict";
import test from "node:test";
import {
  ProbeCheckError,
  probeDedicatedWorkerHealth,
  probeRecoveryWorkerHealth,
  probeWorkerHealth,
  readExpectedWorker,
} from "./production-worker-ingress-probe.mjs";

const env = {
  SCW_DEPLOY_SECRET_KEY: "deployment-key-must-not-be-logged",
  SCW_PROJECT_ID: "11111111-1111-4111-8111-111111111111",
  SCW_WORKER_NAMESPACE_ID: "22222222-2222-4222-8222-222222222222",
  SCW_PRIVATE_NETWORK_ID: "33333333-3333-4333-8333-333333333333",
};
const workerId = "44444444-4444-4444-8444-444444444444";
const endpoint = "worker.fnc.fr-par.scw.cloud";
const expectedImage =
  "rg.fr-par.scw.cloud/doz-manager-production/migration:936bd1426445c074e79889d6a7f3bd25af0a5f77-51570648478";

function fixtures(overrides = {}) {
  return {
    namespace: {
      id: env.SCW_WORKER_NAMESPACE_ID,
      name: "doz-manager-production-migrations",
      project_id: env.SCW_PROJECT_ID,
      ...overrides.namespace,
    },
    list: {
      total_count: 1,
      containers: [
        {
          id: workerId,
          name: "doz-manager-migrations",
          namespace_id: env.SCW_WORKER_NAMESPACE_ID,
        },
      ],
      ...overrides.list,
    },
    worker: {
      id: workerId,
      namespace_id: env.SCW_WORKER_NAMESPACE_ID,
      name: "doz-manager-migrations",
      image: expectedImage,
      status: "ready",
      privacy: "private",
      https_connections_only: true,
      default_public_endpoint_enabled: true,
      private_endpoint: null,
      private_network_id: env.SCW_PRIVATE_NETWORK_ID,
      public_endpoint: endpoint,
      ...overrides.worker,
    },
  };
}

function response(status, body) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { "content-type": "application/json" },
  });
}

function apiRequest(overrides = {}, healthOutcomes = []) {
  const data = fixtures(overrides);
  const calls = [];
  let healthIndex = 0;
  const request = async (input, options = {}) => {
    const url = new URL(input);
    calls.push({ url, options });
    if (url.pathname === "/health") {
      const outcome = healthOutcomes[healthIndex++];
      if (outcome instanceof Error) throw outcome;
      if (outcome instanceof Response) return outcome;
      return response(outcome ?? 403);
    }
    if (url.pathname.endsWith("/namespaces/" + env.SCW_WORKER_NAMESPACE_ID))
      return response(200, data.namespace);
    if (url.pathname.endsWith("/containers") && url.searchParams.has("name"))
      return response(200, data.list);
    if (url.pathname.endsWith("/containers/" + workerId))
      return response(200, data.worker);
    throw new Error("Unexpected mocked request");
  };
  return { request, calls };
}

test("precheck accepts the expected worker without sending an ingress request", async () => {
  const { request, calls } = apiRequest();
  const result = await readExpectedWorker(env, request, () => {});
  assert.equal(result.health.href, `https://${endpoint}/health`);
  assert.deepEqual(result.auth, {
    "X-Auth-Token": env.SCW_DEPLOY_SECRET_KEY,
  });
  assert.equal(calls.length, 3);
  assert.ok(calls.every(({ url }) => url.hostname === "api.scaleway.com"));
});

test("precheck reports missing credentials and invalid variable names without values", async () => {
  for (const [badEnv, stage] of [
    [{ ...env, SCW_DEPLOY_SECRET_KEY: "" }, "deployment credential presence"],
    [{ ...env, SCW_PROJECT_ID: "bad-project" }, "project ID format"],
    [
      { ...env, SCW_WORKER_NAMESPACE_ID: "bad-namespace" },
      "worker namespace ID format",
    ],
    [
      { ...env, SCW_PRIVATE_NETWORK_ID: "bad-network" },
      "private network ID format",
    ],
  ]) {
    const { request, calls } = apiRequest();
    await assert.rejects(readExpectedWorker(badEnv, request), (error) => {
      assert.ok(error instanceof ProbeCheckError);
      assert.equal(error.stage, stage);
      return true;
    });
    assert.equal(calls.length, 0);
  }
});

test("precheck names the exact namespace, list, worker, and endpoint validation", async (t) => {
  const cases = [
    ["namespace identity", { namespace: { id: "wrong" } }],
    ["namespace name", { namespace: { name: "wrong" } }],
    ["namespace project", { namespace: { project_id: "wrong" } }],
    ["worker list total count", { list: { total_count: 2 } }],
    ["worker list size", { list: { containers: [] } }],
    ["worker ID format", { list: { containers: [{ id: "bad" }] } }],
    ["worker identity", { worker: { name: "wrong" } }],
    ["worker release revision", { worker: { image: "wrong" } }],
    ["worker state", { worker: { status: "stopped" } }],
    ["worker privacy", { worker: { privacy: "public" } }],
    ["worker HTTPS setting", { worker: { https_connections_only: false } }],
    [
      "standard endpoint setting",
      { worker: { default_public_endpoint_enabled: false } },
    ],
    ["private endpoint setting", { worker: { private_endpoint: "enabled" } }],
    ["private network setting", { worker: { private_network_id: "wrong" } }],
    ["endpoint value", { worker: { public_endpoint: null } }],
    [
      "endpoint URL validation",
      { worker: { public_endpoint: "http://worker.fnc.fr-par.scw.cloud" } },
    ],
  ];
  for (const [stage, overrides] of cases) {
    await t.test(stage, async () => {
      const { request } = apiRequest(overrides);
      await assert.rejects(readExpectedWorker(env, request), (error) => {
        assert.ok(error instanceof ProbeCheckError);
        assert.equal(error.stage, stage);
        return true;
      });
    });
  }
});

test("endpoint validation accepts safe Scaleway origins including nested labels", async (t) => {
  for (const public_endpoint of [
    "worker.fnc.fr-par.scw.cloud",
    "https://worker.fnc.fr-par.scw.cloud/",
    "worker.internal.fnc.fr-par.scw.cloud",
  ]) {
    await t.test(
      "accepts a valid Scaleway origin without probing it",
      async () => {
        const { request, calls } = apiRequest({ worker: { public_endpoint } });
        const result = await readExpectedWorker(env, request, () => {});
        const expectedHost = public_endpoint
          .replace(/^https:\/\//, "")
          .replace(/\/$/, "");
        assert.equal(result.health.href, `https://${expectedHost}/health`);
        assert.equal(calls.length, 3);
        assert.ok(
          calls.every(({ url }) => url.hostname === "api.scaleway.com"),
        );
      },
    );
  }
});

test("endpoint validation remains strict and makes no network calls for rejected forms", async (t) => {
  const invalidEndpoints = [
    "http://worker.fnc.fr-par.scw.cloud",
    "https://worker.fnc.fr-par.scw.cloud:8443",
    "https://user@worker.fnc.fr-par.scw.cloud",
    "https://worker.fnc.fr-par.scw.cloud/path",
    "https://worker.fnc.fr-par.scw.cloud?query=value",
    "https://worker.fnc.fr-par.scw.cloud#fragment",
    "https://worker.other.scw.cloud",
    "https://worker.fnc.fr-par.scw.cloud.evil.example",
  ];
  for (const public_endpoint of invalidEndpoints) {
    await t.test("rejects endpoint syntax without displaying it", async () => {
      const { request, calls } = apiRequest({ worker: { public_endpoint } });
      await assert.rejects(
        readExpectedWorker(env, request, () => {}),
        (error) => error.stage === "endpoint URL validation",
      );
      assert.equal(calls.length, 3);
      assert.ok(calls.every(({ url }) => url.hostname === "api.scaleway.com"));
    });
  }
});

test("management API status is logged separately and does not expose values", async () => {
  const reports = [];
  const request = async () => response(403, { private: "response body" });
  await assert.rejects(
    readExpectedWorker(env, request, (line) => reports.push(line)),
    (error) => {
      assert.equal(error.stage, "Namespace lookup API read");
      return true;
    },
  );
  assert.deepEqual(reports, ["Management API Namespace lookup: HTTP 403"]);
  assert.ok(!reports.join(" ").includes(env.SCW_DEPLOY_SECRET_KEY));
  assert.ok(!reports.join(" ").includes(env.SCW_PROJECT_ID));
  assert.ok(!reports.join(" ").includes("response body"));
});

function deploymentReport(status, requestId) {
  return new RegExp(
    `^Deployment key: HTTP ${status}; received at \\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z; X-Request-ID: ${requestId}$`,
  );
}

test("unexpected deployment key success reports its UTC timestamp and request ID only", async () => {
  const id = "12345678-abcd-1234-5678-abcdef123456";
  const { request } = apiRequest({}, [
    new Response(null, {
      status: 403,
      headers: { "X-Request-ID": "00000000-0000-0000-0000-000000000000" },
    }),
    new Response("do-not-log-body", {
      status: 200,
      headers: { "X-Request-ID": id, "X-Other": "do-not-log-header" },
    }),
  ]);
  const reports = [];
  assert.equal(
    await probeWorkerHealth(env, request, (line) => reports.push(line)),
    false,
  );
  assert.equal(reports.length, 2);
  assert.equal(reports[0], "No token: HTTP 403");
  assert.match(reports[1], deploymentReport(200, id));
});

test("unsafe, combined and secret-matching request IDs are not echoed", async () => {
  const id = "12345678-abcd-1234-5678-abcdef123456";
  const credentials = { ...env, SCW_DEPLOY_SECRET_KEY: id };
  for (const value of [
    "::warning::untrusted",
    `${id}, ${id}`,
    id.toUpperCase(),
  ]) {
    const { request } = apiRequest({}, [
      403,
      new Response(null, {
        status: 403,
        headers: { "x-request-id": value },
      }),
    ]);
    const reports = [];
    assert.equal(
      await probeWorkerHealth(credentials, request, (line) =>
        reports.push(line),
      ),
      true,
    );
    assert.equal(reports.length, 2);
    assert.match(reports[1], deploymentReport(403, "omitted"));
  }
});

test("both health probes run and report separate statuses when the first status is unexpected", async () => {
  const { request, calls } = apiRequest({}, [200, 403]);
  const reports = [];
  const passed = await probeWorkerHealth(env, request, (line) =>
    reports.push(line),
  );
  const healthCalls = calls.filter(({ url }) => url.pathname === "/health");
  assert.equal(passed, false);
  assert.equal(healthCalls.length, 2);
  assert.deepEqual(
    healthCalls.map(({ options }) => options.redirect),
    ["manual", "manual"],
  );
  assert.deepEqual(
    healthCalls.map(({ options }) => options.headers),
    [{}, { "X-Auth-Token": env.SCW_DEPLOY_SECRET_KEY }],
  );
  assert.equal(reports.length, 2);
  assert.equal(reports[0], "No token: HTTP 200");
  assert.match(reports[1], deploymentReport(403, "missing"));
  assert.ok(!reports.join(" ").includes(env.SCW_DEPLOY_SECRET_KEY));
});

test("both health probes run after a transport error without logging its details", async () => {
  const { request, calls } = apiRequest({}, [
    new Error("private URL and token"),
    403,
  ]);
  const reports = [];
  const passed = await probeWorkerHealth(env, request, (line) =>
    reports.push(line),
  );
  const healthCalls = calls.filter(({ url }) => url.pathname === "/health");
  assert.equal(passed, false);
  assert.equal(healthCalls.length, 2);
  assert.equal(reports.length, 2);
  assert.equal(reports[0], "No token: request failed without a usable result");
  assert.match(reports[1], deploymentReport(403, "missing"));
  assert.ok(!reports.join(" ").includes("private URL"));
  assert.ok(!reports.join(" ").includes(env.SCW_DEPLOY_SECRET_KEY));
});

const invocationEnv = {
  ...env,
  MIGRATION_WORKER_IAM_TOKEN: "invocation-key-must-not-be-logged",
};
const ready = {
  outcome: "ready",
  revision: "936bd1426445c074e79889d6a7f3bd25af0a5f77",
};

test("the dedicated mode sends a single authenticated GET only after the management reads", async (t) => {
  const notConfirmed = "Worker readiness and expected revision not confirmed";
  const cases = [
    [
      "valid response",
      response(200, ready),
      true,
      [
        "Invocation key: HTTP 200",
        "Worker readiness and expected revision confirmed",
      ],
    ],
    [
      "wrong revision",
      response(200, { ...ready, revision: "do-not-log-revision" }),
      false,
      ["Invocation key: HTTP 200", notConfirmed],
    ],
    [
      "wrong outcome",
      response(200, { ...ready, outcome: "do-not-log-outcome" }),
      false,
      ["Invocation key: HTTP 200", notConfirmed],
    ],
    [
      "invalid JSON",
      new Response("do-not-log-body"),
      false,
      [
        "Invocation key: HTTP 200",
        "Worker readiness and revision not confirmed: invalid JSON",
      ],
    ],
    [
      "forbidden",
      response(403, { detail: "do-not-log-body" }),
      false,
      ["Invocation key: HTTP 403"],
    ],
    [
      "redirect",
      Response.redirect("https://private.example/health"),
      false,
      ["Invocation key: HTTP 302"],
    ],
    [
      "network error",
      new Error("do-not-log-error"),
      false,
      ["Invocation key: request failed without a usable result"],
    ],
  ];
  for (const [label, workerResponse, expected, expectedReports] of cases) {
    await t.test(label, async () => {
      const { request, calls } = apiRequest({}, [workerResponse]);
      const reports = [];
      assert.equal(
        await probeDedicatedWorkerHealth(invocationEnv, request, (line) =>
          reports.push(line),
        ),
        expected,
      );
      assert.equal(calls.length, 4);
      for (const { url, options } of calls.slice(0, 3)) {
        assert.equal(url.origin, "https://api.scaleway.com");
        assert.equal(options.method, "GET");
        assert.deepEqual(options.headers, {
          "X-Auth-Token": env.SCW_DEPLOY_SECRET_KEY,
        });
      }
      const { url, options } = calls[3];
      assert.equal(url.href, `https://${endpoint}/health`);
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "manual");
      assert.deepEqual(options.headers, {
        "X-Auth-Token": invocationEnv.MIGRATION_WORKER_IAM_TOKEN,
      });
      assert.deepEqual(reports, expectedReports);
    });
  }
});

test("the dedicated mode never calls ingress when the target or origin fails validation", async () => {
  for (const [worker, stage] of [
    [{ image: "unexpected" }, "worker release revision"],
    [{ public_endpoint: "https://worker.example" }, "endpoint URL validation"],
  ]) {
    const { request, calls } = apiRequest({ worker });
    await assert.rejects(
      probeDedicatedWorkerHealth(invocationEnv, request, () => {}),
      (error) => error instanceof ProbeCheckError && error.stage === stage,
    );
    assert.equal(calls.length, 3);
    for (const { url, options } of calls) {
      assert.equal(url.origin, "https://api.scaleway.com");
      assert.deepEqual(options.headers, {
        "X-Auth-Token": env.SCW_DEPLOY_SECRET_KEY,
      });
    }
  }
});

test("recovery health matches the recovery GET and reports only safe diagnostics", async (t) => {
  const confirmed =
    "Recovery health: expected revision confirmed; outcome ready confirmed";
  const cases = [
    [
      "ready",
      response(200, ready),
      true,
      ["Recovery health: HTTP 200", confirmed],
    ],
    [
      "incorrect revision",
      response(200, { ...ready, revision: "do-not-log" }),
      false,
      [
        "Recovery health: HTTP 200",
        "Recovery health: expected revision not confirmed; outcome ready confirmed",
      ],
    ],
    [
      "incorrect outcome",
      response(200, { ...ready, outcome: "do-not-log" }),
      false,
      [
        "Recovery health: HTTP 200",
        "Recovery health: expected revision confirmed; outcome ready not confirmed",
      ],
    ],
    [
      "invalid JSON",
      new Response("do-not-log"),
      false,
      ["Recovery health: HTTP 200", "Recovery health: invalid JSON"],
    ],
    [
      "body read error",
      new Response(
        new ReadableStream({ start: (c) => c.error(new Error("do-not-log")) }),
      ),
      false,
      [
        "Recovery health: HTTP 200",
        "Recovery health: could not read response body",
      ],
    ],
    [
      "timeout while reading",
      new Response(
        new ReadableStream({
          start: (c) => c.error(new DOMException("do-not-log", "TimeoutError")),
        }),
      ),
      false,
      [
        "Recovery health: HTTP 200",
        "Recovery health: timeout while reading response (15 s)",
      ],
    ],
    [
      "redirect not followed",
      Response.redirect("https://private.example/health"),
      false,
      ["Recovery health: HTTP 302"],
    ],
    [
      "forbidden",
      response(403, { detail: "do-not-log" }),
      false,
      ["Recovery health: HTTP 403"],
    ],
    [
      "timeout before headers",
      new DOMException("do-not-log", "TimeoutError"),
      false,
      ["Recovery health: timeout before response (15 s)"],
    ],
    [
      "transport error",
      new Error("do-not-log"),
      false,
      ["Recovery health: transport error before response"],
    ],
  ];
  for (const [label, reply, passed, expectedLogs] of cases) {
    await t.test(label, async () => {
      const { request, calls } = apiRequest({}, [reply]);
      const reports = [];
      assert.equal(
        await probeRecoveryWorkerHealth(invocationEnv, request, (line) =>
          reports.push(line),
        ),
        passed,
      );
      assert.equal(calls.length, 4);
      for (const { url, options } of calls.slice(0, 3)) {
        assert.equal(url.origin, "https://api.scaleway.com");
        assert.equal(options.method, "GET");
        assert.deepEqual(options.headers, {
          "X-Auth-Token": env.SCW_DEPLOY_SECRET_KEY,
        });
      }
      const { url, options } = calls[3];
      assert.equal(url.href, `https://${endpoint}/health`);
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "manual");
      assert.deepEqual(options.headers, {
        "X-Auth-Token": invocationEnv.MIGRATION_WORKER_IAM_TOKEN,
        "X-Release-Sha": ready.revision,
      });
      assert.deepEqual(reports, expectedLogs);
    });
  }
});

test("recovery health fails closed on invalid origin or missing credentials", async () => {
  const unsafe = apiRequest({
    worker: { public_endpoint: "https://private.example" },
  });
  await assert.rejects(
    probeRecoveryWorkerHealth(invocationEnv, unsafe.request, () => {}),
    { stage: "endpoint URL validation" },
  );
  assert.equal(unsafe.calls.length, 3);
  assert.ok(
    unsafe.calls.every(({ url }) => url.origin === "https://api.scaleway.com"),
  );
  const missing = apiRequest();
  await assert.rejects(
    probeRecoveryWorkerHealth(env, missing.request, () => {}),
    { stage: "invocation credential presence" },
  );
  assert.equal(missing.calls.length, 0);
});

test("missing or reused invocation credentials fail before any request", async () => {
  for (const [token, stage] of [
    ["", "invocation credential presence"],
    [env.SCW_DEPLOY_SECRET_KEY, "distinct invocation credential"],
  ]) {
    const { request, calls } = apiRequest();
    await assert.rejects(
      probeDedicatedWorkerHealth(
        { ...invocationEnv, MIGRATION_WORKER_IAM_TOKEN: token },
        request,
      ),
      (error) => error instanceof ProbeCheckError && error.stage === stage,
    );
    assert.equal(calls.length, 0);
  }
});
