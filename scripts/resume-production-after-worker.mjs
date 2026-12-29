import { execFile as run } from "node:child_process";
import { appendFileSync } from "node:fs";
import { promisify } from "node:util";
import { verifyWorkerIngress } from "./deploy-production-container.mjs";
import { confirmMigration } from "./invoke-migration-worker.mjs";
import {
  recoveryDigests,
  recoveryImage,
  recoverySha,
} from "./production-recovery-release.mjs";
import { readExpectedWorker } from "./production-worker-ingress-probe.mjs";

const execFile = promisify(run);

async function inspectImage(image) {
  const { stdout } = await execFile(
    "docker",
    ["buildx", "imagetools", "inspect", image],
    { timeout: 30_000 },
  );
  return stdout;
}

export async function verifyRecoveryDigests(inspect = inspectImage) {
  const images = {};
  for (const [role, digest] of Object.entries(recoveryDigests)) {
    const image = recoveryImage(role);
    let matches;
    try {
      // Only match the top-level manifest digest, never a platform entry.
      matches = [
        ...(await inspect(image)).matchAll(
          /^Digest:[ \t]+(sha256:[a-f0-9]{64})[ \t]*$/gm,
        ),
      ];
    } catch {
      throw new Error(`${role}: recovery image could not be inspected.`);
    }
    if (matches.length !== 1 || matches[0][1] !== digest)
      throw new Error(`${role}: recovery image digest not confirmed.`);
    images[role] = image;
  }
  return images;
}

export async function migrateOnExistingWorker(env, request = fetch) {
  const token = env.MIGRATION_WORKER_IAM_TOKEN;
  if (!token || token === env.SCW_DEPLOY_SECRET_KEY)
    throw new Error(
      "Missing or reused invocation credential. No migration sent.",
    );

  let origin;
  try {
    const worker = await readExpectedWorker(env, request, () => {});
    origin = await verifyWorkerIngress(
      worker.health.origin,
      env.SCW_DEPLOY_SECRET_KEY,
      request,
    );
  } catch {
    throw new Error(
      "Worker identity, revision, configuration or ingress not confirmed. No migration sent.",
    );
  }

  await confirmMigration({
    origin,
    revision: recoverySha,
    token,
    fetchResponse: request,
  });
}

if (import.meta.main) {
  try {
    if (process.argv[2] === "verify-images") {
      const images = await verifyRecoveryDigests();
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `api=${images.api}\nweb=${images.web}\n`,
      );
      console.info(
        "All three recovery image digests match the interrupted run.",
      );
    } else if (process.argv[2] === "migrate") {
      await migrateOnExistingWorker(process.env);
      console.info("Migration confirmed for the pinned recovery release.");
    } else {
      console.error("Unknown recovery command.");
      process.exitCode = 1;
    }
  } catch (error) {
    // The migration helper converts provider and transport errors into fixed
    // messages. Never print Docker output or filesystem exception details.
    console.error(
      process.argv[2] === "migrate"
        ? error.message
        : "Recovery image verification failed. No migration sent.",
    );
    process.exitCode = 1;
  }
}
