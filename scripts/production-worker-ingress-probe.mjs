import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultOrigin } from "./deploy-production-container.mjs";
import { recoveryImage, recoverySha } from "./production-recovery-release.mjs";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const apiBase = "https://api.scaleway.com/containers/v1/regions/fr-par";
const workerName = "doz-manager-migrations";
const expectedNamespaceName = "doz-manager-production-migrations";
const expectedImage = recoveryImage("migration");
export class ProbeCheckError extends Error {
  constructor(stage) {
    super(stage);
    this.name = "ProbeCheckError";
    this.stage = stage;
  }
}

function check(stage, condition) {
  if (!condition) throw new ProbeCheckError(stage);
}

async function cancelBody(response) {
  try {
    await response.body?.cancel();
  } catch {
    // The response body is intentionally not inspected or logged.
  }
}

async function managementGet(path, label, auth, request, report) {
  let response;
  try {
    response = await request(`${apiBase}${path}`, {
      method: "GET",
      headers: auth,
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ProbeCheckError(`${label} API read`);
  }
  if (!response.ok) {
    report(`Management API ${label}: HTTP ${response.status}`);
    await cancelBody(response);
    throw new ProbeCheckError(`${label} API read`);
  }
  try {
    return await response.json();
  } catch {
    throw new ProbeCheckError(`${label} API response`);
  }
}

export async function readExpectedWorker(
  env,
  request = fetch,
  report = console.log,
) {
  const token = env.SCW_DEPLOY_SECRET_KEY;
  const project = env.SCW_PROJECT_ID;
  const namespace = env.SCW_WORKER_NAMESPACE_ID;
  const network = env.SCW_PRIVATE_NETWORK_ID;
  const auth = token ? { "X-Auth-Token": token } : {};

  check("deployment credential presence", Boolean(token));
  check("project ID format", uuid.test(project ?? ""));
  check("worker namespace ID format", uuid.test(namespace ?? ""));
  check("private network ID format", uuid.test(network ?? ""));

  const ns = await managementGet(
    `/namespaces/${namespace}`,
    "Namespace lookup",
    auth,
    request,
    report,
  );
  check("namespace identity", ns.id === namespace);
  check("namespace name", ns.name === expectedNamespaceName);
  check("namespace project", ns.project_id === project);

  const query = new URLSearchParams({
    project_id: project,
    namespace_id: namespace,
    name: workerName,
  });
  const list = await managementGet(
    `/containers?${query}`,
    "Worker lookup",
    auth,
    request,
    report,
  );
  check("worker list total count", list.total_count === 1);
  check(
    "worker list size",
    Array.isArray(list.containers) && list.containers.length === 1,
  );

  const id = list.containers[0].id;
  check("worker ID format", uuid.test(id ?? ""));
  const worker = await managementGet(
    `/containers/${id}`,
    "Worker read",
    auth,
    request,
    report,
  );
  check(
    "worker identity",
    worker.id === id &&
      worker.namespace_id === namespace &&
      worker.name === workerName,
  );
  check("worker release revision", worker.image === expectedImage);
  check("worker state", worker.status === "ready");
  check("worker privacy", worker.privacy === "private");
  check("worker HTTPS setting", worker.https_connections_only === true);
  check(
    "standard endpoint setting",
    worker.default_public_endpoint_enabled === true,
  );
  check("private endpoint setting", !worker.private_endpoint);
  check("private network setting", worker.private_network_id === network);

  const endpoint = worker.public_endpoint;
  check("endpoint value", typeof endpoint === "string" && endpoint.length > 0);
  try {
    return {
      health: new URL("/health", defaultOrigin(endpoint)),
      auth,
    };
  } catch {
    throw new ProbeCheckError("endpoint URL validation");
  }
}

export async function probeWorkerHealth(
  env,
  request = fetch,
  report = console.log,
) {
  const { health, auth } = await readExpectedWorker(env, request, report);
  let bothDenied = true;
  for (const [label, headers] of [
    ["No token", {}],
    ["Deployment key", auth],
  ]) {
    try {
      const response = await request(health, {
        method: "GET",
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      });
      if (label === "Deployment key") {
        const receivedAt = new Date().toISOString();
        const requestId = response.headers.get("x-request-id");
        const safeRequestId =
          requestId?.length === 36 &&
          uuid.test(requestId.toLowerCase()) &&
          requestId.toLowerCase() !== env.SCW_DEPLOY_SECRET_KEY.toLowerCase();
        report(
          `${label}: HTTP ${response.status}; received at ${receivedAt}; X-Request-ID: ${safeRequestId ? requestId : requestId === null ? "missing" : "omitted"}`,
        );
      } else {
        report(`${label}: HTTP ${response.status}`);
      }
      bothDenied &&= response.status === 403;
      await cancelBody(response);
    } catch {
      report(`${label}: request failed without a usable result`);
      bothDenied = false;
    }
  }
  return bothDenied;
}

function invocationToken(env) {
  const token = env.MIGRATION_WORKER_IAM_TOKEN;
  check("invocation credential presence", Boolean(token));
  check("distinct invocation credential", token !== env.SCW_DEPLOY_SECRET_KEY);
  return token;
}

export async function probeDedicatedWorkerHealth(
  env,
  request = fetch,
  report = console.log,
) {
  const token = invocationToken(env);
  const { health } = await readExpectedWorker(env, request, report);

  let response;
  try {
    response = await request(health, {
      method: "GET",
      headers: { "X-Auth-Token": token },
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    report("Invocation key: request failed without a usable result");
    return false;
  }
  report(`Invocation key: HTTP ${response.status}`);
  if (response.status !== 200) {
    await cancelBody(response);
    return false;
  }

  let body;
  try {
    body = await response.json();
  } catch {
    report("Worker readiness and revision not confirmed: invalid JSON");
    return false;
  }
  const confirmed = body?.outcome === "ready" && body?.revision === recoverySha;
  report(
    confirmed
      ? "Worker readiness and expected revision confirmed"
      : "Worker readiness and expected revision not confirmed",
  );
  return confirmed;
}

export async function probeRecoveryWorkerHealth(
  env,
  request = fetch,
  report = console.log,
) {
  const token = invocationToken(env);
  const { health } = await readExpectedWorker(env, request, report);
  const signal = AbortSignal.timeout(15_000);

  let response;
  try {
    response = await request(health, {
      method: "GET",
      headers: { "X-Auth-Token": token, "X-Release-Sha": recoverySha },
      // Like redirect: "error" in delivery, this never follows a redirect.
      // Manual mode additionally makes the first response status observable.
      redirect: "manual",
      signal,
    });
  } catch (error) {
    report(
      signal.aborted || error?.name === "TimeoutError"
        ? "Recovery health: timeout before response (15 s)"
        : "Recovery health: transport error before response",
    );
    return false;
  }

  report(`Recovery health: HTTP ${response.status}`);
  if (response.status !== 200) {
    await cancelBody(response);
    return false;
  }

  let body;
  try {
    body = await response.json();
  } catch (error) {
    report(
      signal.aborted || error?.name === "TimeoutError"
        ? "Recovery health: timeout while reading response (15 s)"
        : error instanceof SyntaxError
          ? "Recovery health: invalid JSON"
          : "Recovery health: could not read response body",
    );
    return false;
  }

  const revisionMatches = body?.revision === recoverySha;
  const ready = body?.outcome === "ready";
  report(
    `Recovery health: expected revision ${revisionMatches ? "confirmed" : "not confirmed"}; outcome ready ${ready ? "confirmed" : "not confirmed"}`,
  );
  return revisionMatches && ready;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const mode = process.argv[2] ?? "denials";
    const probes = new Map([
      ["denials", probeWorkerHealth],
      ["dedicated", probeDedicatedWorkerHealth],
      ["recovery-health", probeRecoveryWorkerHealth],
    ]);
    const probe = probes.get(mode);
    check("probe mode", Boolean(probe));
    const passed = await probe(process.env);
    process.exitCode = passed ? 0 : 1;
  } catch (error) {
    const stage = error instanceof ProbeCheckError ? error.stage : "precheck";
    console.error(`Precheck failed at ${stage}. No ingress probe sent.`);
    process.exitCode = 1;
  }
}
