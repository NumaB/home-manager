#!/usr/bin/env bash
set -euo pipefail

if [[ "${CONFIRM_NO_MANUAL_MIGRATION:-}" != true ]]; then
  echo 'Recovery requires confirmation that no migration was started outside the workflow.' >&2
  exit 1
fi

# The uninterrupted sequence is also a one-shot fence: any intervening run
# (including a failed or canceled recovery) requires a new incident review.
if [[ "$GITHUB_RUN_NUMBER" != 9 || "${GITHUB_RUN_ATTEMPT:-}" != 1 ]] || ! gh api \
  "repos/$GITHUB_REPOSITORY/actions/workflows/production.yml/runs?per_page=100" |
  jq -e --argjson current "$GITHUB_RUN_NUMBER" '
    [.workflow_runs[] | select(.run_number < $current)] | max_by(.run_number)
    | .id == 51570648478 and .run_number == 8 and .run_attempt == 1
      and .event == "workflow_dispatch" and .head_branch == "main"
      and .head_sha == "936bd1426445c074e79889d6a7f3bd25af0a5f77"
      and .status == "completed" and .conclusion == "failure"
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
