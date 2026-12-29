export const recoverySha = "936bd1426445c074e79889d6a7f3bd25af0a5f77";
export const recoveryRunId = "51570648478";
export const recoveryDigests = Object.freeze({
  migration:
    "sha256:da0d99c90f7a5362d055d056c0393dcf61f83677af417b9238ae011bb5489342",
  api: "sha256:720b19bb55fbf0dd63327a182caedfba7691fba1382b9d3364ee21ff9b84aa62",
  web: "sha256:356268760cb3af2bcd98f2501cd401ebb02db7d73dd9cfa7b9b525955472fa70",
});

export function recoveryImage(role) {
  return `rg.fr-par.scw.cloud/doz-manager-production/${role}:${recoverySha}-${recoveryRunId}`;
}
