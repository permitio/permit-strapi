#!/usr/bin/env bash
set -euo pipefail

# Exit 2 on an incomplete scan, 1 on findings, 0 on clean reports.
trap 'echo "The dependency scan did not complete." >&2; exit 2' ERR
out="${RUNNER_TEMP:?Set RUNNER_TEMP to an empty temporary directory}"
if [[ $# == 1 ]]; then
  # The published direct runtime dependency is pinned. Resolve its transitive packages
  # from scratch, without the development lockfile or the host application's peer packages.
  out="$out/consumer"
  mkdir -p "$out"
  tar -xOzf "$1" package/package.json |
    jq -e 'select(.name == "@permitio/permit-strapi" and .dependencies.permitio != null)
      | {dependencies}' >"$out/package.json"
  yq 'del(.overrides, .patchedDependencies)' pnpm-workspace.yaml >"$out/pnpm-workspace.yaml"
  cd "$out"
  pnpm install --prod --lockfile-only --ignore-scripts --no-frozen-lockfile
fi

pnpm_report="$out/pnpm-audit.json"
trivy_report="$out/trivy.json"
status=0
pnpm audit --json --audit-level=low >"$pnpm_report" || status=$?
# Scan only the current tree's lockfile, including tooling. Do not inherit ignore files.
scan=$(mktemp -d "$out/lock.XXXXXXXX")
cp pnpm-lock.yaml "$scan/"
trivy fs --scanners vuln --pkg-types library --list-all-pkgs --include-dev-deps \
  --format json --output "$trivy_report" --ignorefile /dev/null --ignore-unfixed=false "$scan"

if ! jq -e '
  .error == null and (.advisories | type == "object") and
  (.metadata.totalDependencies | type == "number" and . > 0) and
  (.metadata.vulnerabilities | [.critical,.high,.moderate,.low] |
    all(type == "number" and . >= 0)) and
  ((.advisories | length > 0) == ([.metadata.vulnerabilities[]] | add > 0))
' "$pnpm_report" >/dev/null || [[ $status -gt 1 ]]; then
  echo 'pnpm audit did not report a complete package scan.' >&2
  exit 2
fi
if ! jq -e '
  .SchemaVersion == 2 and
  any(.Results[]; .Type == "pnpm" and .Target == "pnpm-lock.yaml" and
    any(.Packages[]; .Name == "permitio") and
    (.Vulnerabilities == null or (.Vulnerabilities | type == "array")))
' "$trivy_report" >/dev/null; then
  echo 'Trivy did not scan the pnpm lockfile and runtime dependencies.' >&2
  exit 2
fi
jq '.metadata' "$pnpm_report"
jq '.Results[] | {packages: (.Packages | length), findings: (.Vulnerabilities | length)}' \
  "$trivy_report"

if [[ $status -ne 0 ]] || jq -e '.advisories | length > 0' "$pnpm_report" >/dev/null ||
  jq -e 'any(.Results[].Vulnerabilities[]?;
    (.Severity == "HIGH" or .Severity == "CRITICAL") and (.FixedVersion | length > 0))' \
    "$trivy_report" >/dev/null; then
  echo '::error::Dependency alerts found. Review the pnpm and Trivy reports.' >&2
  marker=$(uuidgen)
  echo "::stop-commands::$marker"
  jq '.advisories[] | {module_name,github_advisory_id,severity,patched_versions}' "$pnpm_report"
  jq '.Results[].Vulnerabilities[]? | {PkgName,VulnerabilityID,Severity,FixedVersion}' \
    "$trivy_report"
  echo "::$marker::"
  exit 1
fi
