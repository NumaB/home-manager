#!/usr/bin/env bash
set -euo pipefail

if [[ "${CONFIRM_NO_MANUAL_MIGRATION:-}" != true ]]; then
  echo 'Recovery requires confirmation that no migration was started outside the workflow.' >&2
  exit 1
fi

if [[ "${CONFIRM_RUN_10_INCIDENT_REVIEW:-}" != true ]]; then
  echo 'Recovery requires explicit confirmation of the run 10 incident checklist.' >&2
  exit 1
fi

# Run 10 reached the POST path. This is a reviewed incident recovery, not
# a retry of the pre-POST stop. Only the next first attempt is allowed.
if [[ "${GITHUB_RUN_NUMBER:-}" != 11 || "${GITHUB_RUN_ATTEMPT:-}" != 1 ]] || ! gh api \
  "repos/$GITHUB_REPOSITORY/actions/workflows/production.yml/runs?per_page=100" |
  jq -e --argjson current "$GITHUB_RUN_NUMBER" '
    def failed_run($number; $id; $sha):
      .id == $id and .run_number == $number and .run_attempt == 1
      and .event == "workflow_dispatch" and .head_branch == "main"
      and .head_sha == $sha and .status == "completed" and .conclusion == "failure";
    [.workflow_runs[] | select(.run_number < $current) | select(.run_number >= 8)] | sort_by(.run_number)
    | length == 3
      and (.[0] | failed_run(8; 51570648478; "936bd1426445c074e79889d6a7f3bd25af0a5f77"))
      and (.[1] | failed_run(9; 52497851324; "b230723fffe524f6d542c85443eab58b85e4b6ce"))
      and (.[2] | failed_run(10; 52500560026; "fb41e15f20c76b5dbccf1dd553d36b702e26c345"))
  ' >/dev/null; then
  echo 'Recovery stopped: unexpected production delivery history. Do not retry.' >&2
  exit 1
fi

if ! gh api "repos/$GITHUB_REPOSITORY/actions/runs/51570648478/attempts/1/jobs" |
  jq -e '
    def step($name; $conclusion):
      [.steps[] | select(.name == $name) | .conclusion] == [$conclusion];
    [.jobs[] | select(.name == "deliver")] | length == 1 and
    (.[0] | step("Publish immutable release tags and record registry digests"; "success")
      and step("Deploy private worker and verify unauthorized calls are rejected"; "failure")
      and step("Run migration once and require explicit success"; "skipped")
      and step("Deploy and verify API"; "skipped")
      and step("Deploy and verify web"; "skipped"))
  ' >/dev/null; then
  echo 'Recovery stopped: source run steps could not be verified.' >&2
  exit 1
fi

if ! gh api "repos/$GITHUB_REPOSITORY/actions/runs/52497851324/attempts/1/jobs" |
  jq -e '
    def step($name; $conclusion):
      [.steps[] | select(.name == $name) | .conclusion] == [$conclusion];
    [.jobs[] | select(.name == "deliver")] | length == 1 and
    (.[0] | .id == 162411911642 and .conclusion == "failure"
      and step("Verify existing registry images without publishing"; "success")
      and step("Verify the existing API and web setup containers"; "success")
      and step("Deploy private worker and verify unauthorized calls are rejected"; "skipped")
      and step("Run migration once and require explicit success"; "skipped")
      and step("Run recovery migration once on the existing worker"; "failure")
      and step("Deploy and verify API"; "skipped")
      and step("Deploy and verify web"; "skipped"))
  ' >/dev/null; then
  echo 'Recovery stopped: the previous recovery steps could not be verified.' >&2
  exit 1
fi

# Only the fixed pre-POST error from the pinned job is evidence. Neither a
# failed migration step nor a later successful GET alone proves no POST.
if ! gh api --allow-escape-sequences "repos/$GITHUB_REPOSITORY/actions/jobs/162411911642/logs" |
  awk '
    /^[0-9TZ:.-]+ Migration: révision du worker non confirmée\. Aucun POST envoyé\.$/ { before_post++ }
    /^[0-9TZ:.-]+ (Migration: succès non confirmé|Migration confirmed for the pinned recovery release)/ { after_post++ }
    END { exit !(before_post == 1 && after_post == 0) }
  '; then
  echo 'Recovery stopped: no unambiguous evidence of the previous pre-POST stop.' >&2
  exit 1
fi

if ! gh api "repos/$GITHUB_REPOSITORY/actions/runs/52500560026/attempts/1/jobs" |
  jq -e '
    def step($name; $conclusion):
      [.steps[] | select(.name == $name) | .conclusion] == [$conclusion];
    [.jobs[] | select(.name == "deliver")] | length == 1 and
    (.[0] | .id == 162421102925 and .conclusion == "failure"
      and step("Verify existing registry images without publishing"; "success")
      and step("Verify the existing API and web setup containers"; "success")
      and step("Recheck main before migration"; "success")
      and step("Deploy private worker and verify unauthorized calls are rejected"; "skipped")
      and step("Run migration once and require explicit success"; "skipped")
      and step("Run recovery migration once on the existing worker"; "failure")
      and step("Deploy and verify API"; "skipped")
      and step("Deploy and verify web"; "skipped"))
  ' >/dev/null || ! gh api --allow-escape-sequences "repos/$GITHUB_REPOSITORY/actions/jobs/162421102925/logs" |
  awk '
    /^[0-9TZ:.-]+ Migration: succès non confirmé\. Bloquer la livraison et diagnostiquer sans relancer\.$/ { ambiguous++ }
    /^[0-9TZ:.-]+ (Migration: révision du worker non confirmée|Migration confirmed for the pinned recovery release)/ { other++ }
    END { exit !(ambiguous == 1 && other == 0) }
  '; then
  echo 'Recovery stopped: run 10 does not match the reviewed ambiguous POST incident.' >&2
  exit 1
fi

if ! gh api "repos/$GITHUB_REPOSITORY/actions/runs/52499158519" |
  jq -e '
    .run_attempt == 1 and .event == "workflow_dispatch" and .head_branch == "main"
    and .head_sha == "fe3a1f4a7de67565c966ff455a1dfed8f6253046"
    and .path == ".github/workflows/production-worker-ingress-probe.yml"
    and .status == "completed" and .conclusion == "success"
  ' >/dev/null || ! gh api "repos/$GITHUB_REPOSITORY/actions/runs/52499158519/attempts/1/jobs" |
  jq -e '
    [.jobs[] | select(.name == "probe" and .id == 162416325426 and .conclusion == "success")
      | .steps[] | select(.name == "Diagnose the recovery health request without invoking migration")
      | .conclusion] == ["success"]
  ' >/dev/null; then
  echo 'Recovery stopped: the matching read-only health diagnostic could not be verified.' >&2
  exit 1
fi
