const callerTimeoutMs = 16 * 60_000;

export async function confirmMigration({
  origin,
  revision,
  token,
  fetchResponse = fetch,
  timeoutMs = callerTimeoutMs,
}) {
  if (!/^[a-f0-9]{40}$/.test(revision) || !token) {
    throw new Error("Migration: SHA complet et clé IAM requis.");
  }
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new Error("Migration: origine HTTPS du worker requise.");
  }
  if (url.protocol !== "https:" || url.href !== `${url.origin}/`) {
    throw new Error(
      "Migration: origine HTTPS du worker requise, sans chemin ni identifiants.",
    );
  }

  async function expect(path, method, outcome, signal) {
    const response = await fetchResponse(new URL(path, url), {
      method,
      headers: { "X-Auth-Token": token, "X-Release-Sha": revision },
      redirect: "error",
      signal,
    });
    if (response.status !== 200)
      throw new Error("Worker HTTP status was not 200");
    const body = await response.json();
    if (body?.revision !== revision || body?.outcome !== outcome) {
      throw new Error("Unexpected worker response");
    }
  }

  try {
    await expect("/health", "GET", "ready", AbortSignal.timeout(15_000));
  } catch {
    throw new Error(
      "Migration: révision du worker non confirmée. Aucun POST envoyé.",
    );
  }
  try {
    await expect(
      "/migrate",
      "POST",
      "succeeded",
      AbortSignal.timeout(timeoutMs),
    );
  } catch {
    // The POST may have reached the worker even if its response was lost.
    throw new Error(
      "Migration: succès non confirmé. Bloquer la livraison et diagnostiquer sans relancer.",
    );
  }
}

if (import.meta.main) {
  try {
    await confirmMigration({
      origin: process.env.MIGRATION_WORKER_ORIGIN,
      revision: process.env.RELEASE_SHA,
      token: process.env.MIGRATION_WORKER_IAM_TOKEN,
    });
    console.info(`Migration confirmée (${process.env.RELEASE_SHA}).`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
