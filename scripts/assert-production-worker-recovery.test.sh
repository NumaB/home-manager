#!/usr/bin/env bash
set -euo pipefail

export GITHUB_REPOSITORY=NumaB/home-manager GITHUB_RUN_NUMBER=9 GITHUB_RUN_ATTEMPT=1 CONFIRM_NO_MANUAL_MIGRATION=true
export HISTORY='{"workflow_runs":[{"run_number":9,"id":1},{"run_number":8,"id":51570648478,"run_attempt":1,"event":"workflow_dispatch","head_branch":"main","head_sha":"936bd1426445c074e79889d6a7f3bd25af0a5f77","status":"completed","conclusion":"failure"}]}'
export JOBS='{"jobs":[{"name":"deliver","steps":[{"name":"Publish immutable release tags and record registry digests","conclusion":"success"},{"name":"Deploy private worker and verify unauthorized calls are rejected","conclusion":"failure"},{"name":"Run migration once and require explicit success","conclusion":"skipped"},{"name":"Deploy and verify API","conclusion":"skipped"},{"name":"Deploy and verify web","conclusion":"skipped"}]}]}'

# Provide an isolated gh stub: these tests never use GitHub or cloud credentials.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
printf '%s\n' '#!/usr/bin/env bash' 'case "$2" in' \
  '  */production.yml/runs\?*) printf "%s\n" "$HISTORY" ;;' \
  '  */runs/51570648478/attempts/1/jobs) printf "%s\n" "$JOBS" ;;' \
  '  *) exit 99 ;;' 'esac' > "$work/gh"
chmod +x "$work/gh"
export PATH="$work:$PATH"

check() { bash scripts/assert-production-worker-recovery.sh; }
reject() {
  if check >/dev/null 2>&1; then
    echo 'Unexpected successful recovery preflight.' >&2
    exit 1
  fi
}

check
(CONFIRM_NO_MANUAL_MIGRATION=false; reject)
(GITHUB_RUN_NUMBER=10; reject)
(GITHUB_RUN_ATTEMPT=2; reject)
(HISTORY=$(jq -c '.workflow_runs[1].run_attempt = 2' <<< "$HISTORY"); reject)
(HISTORY=$(jq -c '.workflow_runs[1].head_sha = "unexpected"' <<< "$HISTORY"); reject)
(HISTORY='{}'; reject)
(JOBS=$(jq -c '.jobs[0].steps[2].conclusion = "success"' <<< "$JOBS"); reject)
(JOBS=$(jq -c 'del(.jobs[0].steps[2])' <<< "$JOBS"); reject)
(JOBS=$(jq -c '.jobs[0].steps[0].conclusion = "failure"' <<< "$JOBS"); reject)
echo 'Recovery history checks passed (mock GitHub API).'
