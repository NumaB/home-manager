#!/usr/bin/env bash
set -euo pipefail

[[ "$RELEASE_SHA" =~ ^[a-f0-9]{40}$ ]]
[[ "$(git rev-parse HEAD)" == "$RELEASE_SHA" ]]
main=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)
if [[ "$RELEASE_SHA" != "$main" ]]; then
  echo 'Release stopped: the selected commit is no longer at the head of main.' >&2
  exit 1
fi
