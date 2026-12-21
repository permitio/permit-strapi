#!/usr/bin/env bash
set -euo pipefail

# Wait for every page before exposing counts. A later page can still fail.
queue=$(
  gh api --paginate "repos/${GITHUB_REPOSITORY:?}/pulls?state=open&per_page=100" |
    jq --slurp --exit-status --raw-output '
      if length == 0 or any(.[]; type != "array") then error("Missing pull requests") end |
      [.[][] | select(.user.login == "dependabot[bot]") | .created_at | fromdateiso8601] |
      "open=\(length)",
      "oldest_days=\(if length > 0 then ((now - min) / 86400 | floor) else "" end)"
    '
)
printf '%s\n' "$queue" >>"${GITHUB_OUTPUT:?}"
