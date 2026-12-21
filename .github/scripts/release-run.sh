#!/usr/bin/env bash
set -euo pipefail

if ! [[ $RUN_ID =~ ^[1-9][0-9]*$ ]]; then
  echo 'Expected a numeric release workflow run ID.' >&2
  exit 1
fi
endpoint="repos/$GITHUB_REPOSITORY/actions/runs/$RUN_ID"
tag=$(gh api "$endpoint" | jq -er --arg repo "$GITHUB_REPOSITORY" '
  select(.event == "release" and .status == "completed"
    and .repository.full_name == $repo and .path == ".github/workflows/npm-publish.yml")
  | .head_branch | select(test("^v?[0-9]+\\.[0-9]+\\.[0-9]+$"))')
artifact=$(gh api "$endpoint/artifacts?per_page=100" | jq -er '
  [.artifacts[] | select(.expired == false and (.name | test("^npm-package-[0-9]+$")))]
  | max_by(.created_at) | .id | numbers')
echo "tag=$tag"
echo "artifact=$artifact"
