import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const apiOrigin = "https://api.scaleway.com/containers/v1/regions/fr-par";
const images = "rg.fr-par.scw.cloud/doz-manager-production";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const publicHosts = { api: "api.doz-manager.fr", web: "app.doz-manager.fr" };

class ReleaseError extends Error {}

function requireValue(ok, message) {
  if (!ok) throw new ReleaseError(message);
}

export function productionConfig(env) {
  const {
    SCW_PROJECT_ID,
    SCW_APP_NAMESPACE_ID,
    SCW_WORKER_NAMESPACE_ID,
    SCW_PRIVATE_NETWORK_ID,
  } = env;
  const ids = [
    SCW_PROJECT_ID,
    SCW_APP_NAMESPACE_ID,
    SCW_WORKER_NAMESPACE_ID,
    SCW_PRIVATE_NETWORK_ID,
  ];
  requireValue(
    ids.every((value) => uuid.test(value ?? "")) &&
      new Set(ids).size === ids.length,
    "Expected four distinct Scaleway UUIDs (without region prefixes).",
  );
  requireValue(
    env.BOOTSTRAP === "true" || env.BOOTSTRAP === "false",
    "Missing boolean bootstrap setting.",
  );
  return {
    projectId: SCW_PROJECT_ID,
    appNamespace: SCW_APP_NAMESPACE_ID,
    workerNamespace: SCW_WORKER_NAMESPACE_ID,
    privateNetwork: SCW_PRIVATE_NETWORK_ID,
    bootstrap: env.BOOTSTRAP === "true",
  };
}

export function containerSettings(role, config, env) {
  requireValue(
    ["api", "web", "migration"].includes(role),
    "Invalid container role.",
  );
  const worker = role === "migration";
  const namespaceId = worker ? config.workerNamespace : config.appNamespace;
  const { RELEASE_SHA: sha, GITHUB_RUN_ID: runId, RELEASE_IMAGE: image } = env;
  requireValue(
    /^[a-f0-9]{40}$/.test(sha) &&
      /^\d+$/.test(runId) &&
      image === `${images}/${role}:${sha}-${runId}`,
    "Image is not scoped to the expected release and role.",
  );
  return {
    namespaceId,
    name: `doz-manager-${role}`,
    spec: {
      image,
      privacy: worker ? "private" : "public",
      port: 8080,
      protocol: "http1",
      https_connections_only: true,
      enable_default_public_endpoint: true,
      enable_private_endpoint: false,
      min_scale: 0,
      max_scale: 1,
      memory_limit_bytes: 134217728,
      mvcpu_limit: 70,
      timeout: worker ? "1080s" : "60s",
      ...(role !== "web" && { private_network_id: config.privateNetwork }),
      environment_variables:
        role === "api"
          ? {
              CLERK_AUTHORIZED_PARTIES: "https://app.doz-manager.fr",
              WEB_ORIGINS: "https://app.doz-manager.fr",
            }
          : {},
      command: [],
      args: [],
    },
  };
}

function bootstrapSecrets(role, env) {
  const secret = {};
  if (role !== "web") {
    const value = env.BOOTSTRAP_DATABASE_URL;
    requireValue(
      /^postgres(?:ql)?:\/\//.test(value ?? ""),
      "Missing bootstrap PostgreSQL URL.",
    );
    secret.DATABASE_URL = value;
  }
  if (role !== "migration") {
    const value = env.BOOTSTRAP_CLERK_SECRET_KEY;
    requireValue(
      value?.startsWith("sk_live_"),
      "Missing bootstrap Clerk production secret.",
    );
    secret.CLERK_SECRET_KEY = value;
  }
  return secret;
}

export function defaultOrigin(endpoint) {
  let url;
  try {
    url = new URL(endpoint?.includes("://") ? endpoint : `https://${endpoint}`);
  } catch {
    throw new ReleaseError("Invalid Scaleway default endpoint.");
  }
  requireValue(
    url.hostname.endsWith(".fnc.fr-par.scw.cloud") &&
      url.protocol === "https:" &&
      !url.port &&
      url.href === `${url.origin}/`,
    "Unexpected Scaleway default endpoint; no request sent.",
  );
  return url.origin;
}

export async function verifyWorkerIngress(
  endpoint,
  unrelatedToken,
  request = fetch,
) {
  const origin = defaultOrigin(endpoint);
  requireValue(
    unrelatedToken,
    "An IAM credential without ContainersPrivateAccess is required for the worker check.",
  );
  for (const headers of [{}, { "X-Auth-Token": unrelatedToken }]) {
    const response = await request(`${origin}/health`, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    requireValue(
      response.status === 403,
      "Worker route did not reject an unauthorized request with HTTP 403. Migration blocked.",
    );
    await response.body?.cancel();
  }
  return origin;
}

export async function deployContainer(
  role,
  config,
  env,
  request = fetch,
  wait = sleep,
) {
  requireValue(
    env.SCW_DEPLOY_SECRET_KEY,
    "Missing Scaleway deployment credential.",
  );
  const { namespaceId, name, spec } = containerSettings(role, config, env);
  async function api(path, method = "GET", body) {
    const response = await request(`${apiOrigin}${path}`, {
      method,
      headers: {
        "X-Auth-Token": env.SCW_DEPLOY_SECRET_KEY,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(45_000),
    });
    requireValue(
      response.ok,
      `${role}: Scaleway ${method} returned HTTP ${response.status}.`,
    );
    return response.json();
  }

  const namespace = await api(`/namespaces/${namespaceId}`);
  const expectedName =
    role === "migration"
      ? "doz-manager-production-migrations"
      : "doz-manager-production";
  requireValue(
    namespace.id === namespaceId &&
      namespace.name === expectedName &&
      namespace.project_id === config.projectId,
    `${role}: namespace or project mismatch.`,
  );
  const filter = new URLSearchParams({
    project_id: config.projectId,
    namespace_id: namespaceId,
    name,
  });
  const listing = await api(`/containers?${filter}`);
  requireValue(
    Array.isArray(listing.containers) &&
      listing.total_count === listing.containers.length,
    `${role}: incomplete container results.`,
  );
  const candidates = listing.containers.filter(
    (container) =>
      container.name === name && container.namespace_id === namespaceId,
  );
  requireValue(candidates.length <= 1, `${role}: ambiguous container.`);
  const existing = candidates[0];
  if (existing) {
    requireValue(
      uuid.test(existing.id) && existing.status === "ready",
      `${role}: existing container is not ready; investigate before retrying.`,
    );
    requireValue(
      existing.privacy === spec.privacy,
      `${role}: existing container has unexpected visibility; investigate before deploying.`,
    );
    requireValue(
      !existing.image?.startsWith(`${images}/${role}:${env.RELEASE_SHA}-`),
      `${role}: this commit is already configured; investigate before retrying.`,
    );
  } else {
    requireValue(
      config.bootstrap,
      `${role}: container missing; only the first delivery may create it.`,
    );
  }
  const changed = existing
    ? await api(`/containers/${existing.id}`, "PATCH", spec)
    : await api("/containers", "POST", {
        ...spec,
        namespace_id: namespaceId,
        name,
        secret_environment_variables: bootstrapSecrets(role, env),
      });
  requireValue(
    uuid.test(changed.id) && (!existing || changed.id === existing.id),
    `${role}: invalid container ID after write.`,
  );
  for (let attempt = 0; attempt < 80; attempt++) {
    const current = await api(`/containers/${changed.id}`);
    requireValue(
      current.id === changed.id &&
        current.namespace_id === namespaceId &&
        current.name === name,
      `${role}: unexpected container after write.`,
    );
    requireValue(
      !["error", "locked", "deleting"].includes(current.status),
      `${role}: deployment did not reach ready; check Scaleway before retrying.`,
    );
    if (current.status === "ready" && current.image === spec.image) {
      requireValue(
        current.privacy === spec.privacy &&
          current.https_connections_only &&
          current.default_public_endpoint_enabled &&
          !current.private_endpoint &&
          (current.private_network_id ?? null) ===
            (spec.private_network_id ?? null),
        `${role}: unexpected network or privacy settings.`,
      );
      if (role !== "migration" && !config.bootstrap) {
        const query = new URLSearchParams({
          project_id: config.projectId,
          container_id: current.id,
        });
        const domains = await api(`/domains?${query}`);
        requireValue(
          domains.domains?.some(
            (domain) =>
              domain.container_id === current.id &&
              domain.hostname === publicHosts[role] &&
              domain.status === "ready",
          ),
          `${role}: expected custom hostname is not ready on this container.`,
        );
      }
      return current;
    }
    await wait(5000);
  }
  throw new ReleaseError(
    `${role}: the expected deployment did not become ready in time.`,
  );
}

async function verifyPublic(role, origin) {
  const checks =
    role === "api"
      ? [
          ["/api/health", 200],
          ["/api/auth/me", 401],
        ]
      : [
          ["/", 200],
          ["/confidentialite", 200],
        ];
  for (const [path, expected] of checks) {
    const response = await fetch(`${origin}${path}`, {
      redirect: "error",
      signal: AbortSignal.timeout(45_000),
    });
    requireValue(
      response.status === expected,
      `${role}: ${path} did not return HTTP ${expected}.`,
    );
    await response.body?.cancel();
  }
}

if (import.meta.main) {
  const role = process.argv[2];
  try {
    const config = productionConfig(process.env);
    if (role !== "preflight") {
      const container = await deployContainer(role, config, process.env);
      if (role === "migration") {
        const origin = await verifyWorkerIngress(
          container.public_endpoint,
          process.env.SCW_DEPLOY_SECRET_KEY,
        );
        appendFileSync(process.env.GITHUB_OUTPUT, `origin=${origin}\n`);
      } else {
        const origin = defaultOrigin(container.public_endpoint);
        await verifyPublic(role, origin);
        if (!config.bootstrap)
          await verifyPublic(role, `https://${publicHosts[role]}`);
        appendFileSync(
          process.env.GITHUB_STEP_SUMMARY,
          `- ${role}: ${origin}, HTTPS verified${config.bootstrap ? " (default endpoint only)" : ""}.\n`,
        );
      }
      console.info(`${role}: expected image and endpoint checks passed.`);
    }
  } catch (error) {
    // Network errors (including malformed HTTP responses) can carry request data.
    // Only print stable, locally generated messages or a generic failure.
    console.error(
      error instanceof ReleaseError
        ? error.message
        : "Deployment check failed. Inspect provider status without retrying automatically.",
    );
    process.exitCode = 1;
  }
}
