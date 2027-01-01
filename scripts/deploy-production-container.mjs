import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { recoveryImage } from "./production-recovery-release.mjs";

const apiOrigin = "https://api.scaleway.com/containers/v1/regions/fr-par";
const images = "rg.fr-par.scw.cloud/doz-manager-production";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const publicHosts = { api: "api.doz-manager.fr", web: "app.doz-manager.fr" };
const interruptedBootstrapImages = {
  migration: `${images}/migration:0ae59796d110ca1da6528687027000dce127ef9c-51142199589`,
  setup: `${images}/setup:56c347c14efccde17d7bcc29e6a9e07cce29d142-49656014366`,
};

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
    [
      "bootstrap",
      "resume-bootstrap",
      "resume-after-worker",
      "release",
    ].includes(env.DELIVERY_MODE),
    "Invalid production delivery mode.",
  );
  return {
    projectId: SCW_PROJECT_ID,
    appNamespace: SCW_APP_NAMESPACE_ID,
    workerNamespace: SCW_WORKER_NAMESPACE_ID,
    privateNetwork: SCW_PRIVATE_NETWORK_ID,
    bootstrap: env.DELIVERY_MODE !== "release",
    resumeBootstrap: env.DELIVERY_MODE === "resume-bootstrap",
    resumeAfterWorker: env.DELIVERY_MODE === "resume-after-worker",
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
  if (config.resumeAfterWorker) {
    requireValue(!worker, "Recovery must not redeploy the worker.");
    requireValue(
      image === recoveryImage(role),
      "Recovery requires the pinned release image and role.",
    );
  } else {
    requireValue(
      /^[a-f0-9]{40}$/.test(sha) &&
        /^\d+$/.test(runId) &&
        image === `${images}/${role}:${sha}-${runId}`,
      "Image is not scoped to the expected release and role.",
    );
  }
  return {
    namespaceId,
    name: worker ? "doz-manager-migrations" : `doz-manager-${role}`,
    spec: {
      image,
      privacy: worker ? "private" : "public",
      port: 8080,
      protocol: "http1",
      // Scaleway's PATCH uses the singular key; GET returns https_connections_only.
      https_connection_only: true,
      enable_default_public_endpoint: true,
      enable_private_endpoint: false,
      min_scale: 0,
      max_scale: 1,
      // Scaleway observed OOM restarts at 128 MiB during worker requests.
      memory_limit_bytes: (worker ? 512 : 128) * 1024 ** 2,
      // Match the minimum offered in the production Scaleway console.
      mvcpu_limit: 100,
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
  verifyOnly = false,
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
  requireValue(
    existing,
    `${role}: create the container and its runtime secrets in Scaleway before delivering.`,
  );
  requireValue(
    uuid.test(existing.id) && existing.status === "ready",
    `${role}: existing container is not ready; investigate before retrying.`,
  );
  if (config.resumeAfterWorker) {
    const current = await api(`/containers/${existing.id}`);
    requireValue(
      current.id === existing.id &&
        current.namespace_id === namespaceId &&
        current.name === name &&
        current.status === "ready" &&
        current.privacy === "private" &&
        current.image === interruptedBootstrapImages.setup,
      `${role}: recovery found an unexpected setup container.`,
    );
  }
  const setupImage = new RegExp(
    `^${images.replaceAll(".", "\\.")}/setup:[a-f0-9]{40}-\\d+$`,
  ).test(existing.image ?? "");
  if (config.resumeAfterWorker || config.resumeBootstrap) {
    const expectedImage =
      role === "migration"
        ? interruptedBootstrapImages.migration
        : interruptedBootstrapImages.setup;
    requireValue(
      existing.image === expectedImage,
      `${role}: recovery requires the exact image left by the interrupted bootstrap.`,
    );
    if (role === "migration") {
      requireValue(
        existing.private_network_id === config.privateNetwork &&
          existing.default_public_endpoint_enabled === true &&
          !existing.private_endpoint,
        `${role}: recovery found unexpected worker network settings.`,
      );
    }
  } else {
    requireValue(
      config.bootstrap ? setupImage : !setupImage,
      `${role}: bootstrap requires the inert setup image; normal delivery requires a previously deployed release.`,
    );
  }
  requireValue(
    existing.privacy === (config.bootstrap ? "private" : spec.privacy),
    `${role}: existing container has unexpected visibility; investigate before deploying.`,
  );
  requireValue(
    !existing.image?.startsWith(`${images}/${role}:${env.RELEASE_SHA}-`),
    `${role}: this commit is already configured; investigate before retrying.`,
  );
  if (!config.bootstrap && role !== "migration") {
    const query = new URLSearchParams({
      project_id: config.projectId,
      container_id: existing.id,
    });
    const domains = await api(`/domains?${query}`);
    requireValue(
      domains.domains?.some(
        (domain) =>
          domain.container_id === existing.id &&
          domain.hostname === publicHosts[role] &&
          domain.status === "ready",
      ),
      `${role}: expected custom hostname is not ready on this container.`,
    );
  }
  if (verifyOnly) return existing;
  const changed = await api(`/containers/${existing.id}`, "PATCH", spec);
  requireValue(
    changed.id === existing.id,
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
    if (role === "preflight-targets") {
      const env = process.env;
      const targets = config.resumeAfterWorker
        ? ["api", "web"]
        : ["migration", "api", "web"];
      for (const target of targets) {
        await deployContainer(
          target,
          config,
          {
            ...env,
            RELEASE_IMAGE: config.resumeAfterWorker
              ? recoveryImage(target)
              : `${images}/${target}:${env.RELEASE_SHA}-${env.GITHUB_RUN_ID}`,
          },
          fetch,
          sleep,
          true,
        );
      }
      console.info("Scaleway targets verified without writes.");
    } else if (role !== "preflight") {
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
          `- ${role}: HTTPS verified${config.bootstrap ? " (default endpoint only)" : ""}.\n`,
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
