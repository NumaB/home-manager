#!/usr/bin/env bash
set -euo pipefail

export GITHUB_REPOSITORY=NumaB/home-manager GITHUB_RUN_NUMBER=11 GITHUB_RUN_ATTEMPT=1 CONFIRM_NO_MANUAL_MIGRATION=true CONFIRM_RUN_10_INCIDENT_REVIEW=true
export HISTORY='{"workflow_runs":[{"run_number":11,"id":1},{"run_number":10,"id":52500560026,"run_attempt":1,"event":"workflow_dispatch","head_branch":"main","head_sha":"fb41e15f20c76b5dbccf1dd553d36b702e26c345","status":"completed","conclusion":"failure"},{"run_number":9,"id":52497851324,"run_attempt":1,"event":"workflow_dispatch","head_branch":"main","head_sha":"b230723fffe524f6d542c85443eab58b85e4b6ce","status":"completed","conclusion":"failure"},{"run_number":8,"id":51570648478,"run_attempt":1,"event":"workflow_dispatch","head_branch":"main","head_sha":"936bd1426445c074e79889d6a7f3bd25af0a5f77","status":"completed","conclusion":"failure"}]}'
export SOURCE_JOBS='{"jobs":[{"name":"deliver","steps":[{"name":"Publish immutable release tags and record registry digests","conclusion":"success"},{"name":"Deploy private worker and verify unauthorized calls are rejected","conclusion":"failure"},{"name":"Run migration once and require explicit success","conclusion":"skipped"},{"name":"Deploy and verify API","conclusion":"skipped"},{"name":"Deploy and verify web","conclusion":"skipped"}]}]}'
export RECOVERY_JOBS='{"jobs":[{"id":162411911642,"name":"deliver","conclusion":"failure","steps":[{"name":"Verify existing registry images without publishing","conclusion":"success"},{"name":"Verify the existing API and web setup containers","conclusion":"success"},{"name":"Deploy private worker and verify unauthorized calls are rejected","conclusion":"skipped"},{"name":"Run migration once and require explicit success","conclusion":"skipped"},{"name":"Run recovery migration once on the existing worker","conclusion":"failure"},{"name":"Deploy and verify API","conclusion":"skipped"},{"name":"Deploy and verify web","conclusion":"skipped"}]}]}'
export RECOVERY_LOG='2026-12-29T10:09:19.5988015Z Migration: révision du worker non confirmée. Aucun POST envoyé.'
export RUN_10_JOBS=$(jq -c '.jobs[0].id = 162421102925 | .jobs[0].steps += [{"name":"Recheck main before migration","conclusion":"success"}]' <<< "$RECOVERY_JOBS")
export RUN_10_LOG='2026-12-29T10:28:26.4294056Z Migration: succès non confirmé. Bloquer la livraison et diagnostiquer sans relancer.'
export DIAGNOSTIC='{"run_attempt":1,"event":"workflow_dispatch","head_branch":"main","head_sha":"fe3a1f4a7de67565c966ff455a1dfed8f6253046","path":".github/workflows/production-worker-ingress-probe.yml","status":"completed","conclusion":"success"}'
export DIAGNOSTIC_JOBS='{"jobs":[{"id":162416325426,"name":"probe","conclusion":"success","steps":[{"name":"Diagnose the recovery health request without invoking migration","conclusion":"success"}]}]}'

# Isolated gh stub: no GitHub or cloud calls. Fail if an unexpected path is used.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
printf '%s\n' '#!/usr/bin/env bash' 'case "${@: -1}" in' \
  '  */production.yml/runs\?*) printf "%s\n" "$HISTORY" ;;' \
  '  */runs/51570648478/attempts/1/jobs) printf "%s\n" "$SOURCE_JOBS" ;;' \
  '  */runs/52497851324/attempts/1/jobs) printf "%s\n" "$RECOVERY_JOBS" ;;' \
  '  */jobs/162411911642/logs) printf "%s\n" "$RECOVERY_LOG"; exit "${LOG_EXIT:-0}" ;;' \
  '  */runs/52500560026/attempts/1/jobs) printf "%s\n" "$RUN_10_JOBS" ;;' \
  '  */jobs/162421102925/logs) printf "%s\n" "$RUN_10_LOG"; exit "${LOG_10_EXIT:-0}" ;;' \
  '  */runs/52499158519) printf "%s\n" "$DIAGNOSTIC" ;;' \
  '  */runs/52499158519/attempts/1/jobs) printf "%s\n" "$DIAGNOSTIC_JOBS" ;;' \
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

output=$(check 2>&1)
[[ -z "$output" ]]
(CONFIRM_NO_MANUAL_MIGRATION=false; reject)
(CONFIRM_RUN_10_INCIDENT_REVIEW=false; reject)
(unset CONFIRM_RUN_10_INCIDENT_REVIEW; reject)
(GITHUB_RUN_NUMBER=10; reject)
(GITHUB_RUN_NUMBER=12; reject)
(GITHUB_RUN_ATTEMPT=2; reject)
(HISTORY=$(jq -c '.workflow_runs[1].run_attempt = 2' <<< "$HISTORY"); reject)
(HISTORY=$(jq -c '.workflow_runs[2].head_sha = "unexpected"' <<< "$HISTORY"); reject)
(HISTORY=$(jq -c 'del(.workflow_runs[1])' <<< "$HISTORY"); reject)
(HISTORY='{}'; reject)
(SOURCE_JOBS=$(jq -c '.jobs[0].steps[2].conclusion = "success"' <<< "$SOURCE_JOBS"); reject)
(RECOVERY_JOBS=$(jq -c '.jobs[0].steps[4].conclusion = "cancelled"' <<< "$RECOVERY_JOBS"); reject)
(RECOVERY_JOBS=$(jq -c '.jobs[0].steps[5].conclusion = "success"' <<< "$RECOVERY_JOBS"); reject)
(RECOVERY_LOG=''; reject)
(RECOVERY_LOG='2026-12-29T10:09:19Z Migration: succès non confirmé.'; reject)
(RECOVERY_LOG+=$'\n2026-12-29T10:09:19Z Migration: succès non confirmé.'; reject)
(RECOVERY_LOG+=$'\n'"$RECOVERY_LOG"; reject)
(export LOG_EXIT=1; reject)
(RUN_10_LOG=''; reject)
(RUN_10_LOG="$RECOVERY_LOG"; reject)
(RUN_10_LOG+=$'\n2026-12-29T10:28:26Z Migration confirmed for the pinned recovery release.'; reject)
(export LOG_10_EXIT=1; reject)
(RUN_10_JOBS=$(jq -c '.jobs[0].steps[5].conclusion = "success"' <<< "$RUN_10_JOBS"); reject)
(DIAGNOSTIC=$(jq -c '.conclusion = "failure"' <<< "$DIAGNOSTIC"); reject)
(DIAGNOSTIC_JOBS=$(jq -c '.jobs[0].steps[0].name = "Different successful mode"' <<< "$DIAGNOSTIC_JOBS"); reject)
echo 'Recovery history checks passed (mock GitHub API).'
