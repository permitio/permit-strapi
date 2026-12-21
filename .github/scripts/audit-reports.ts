import { InputError } from '#ci/slack.ts';

const severityOrder = ['critical', 'high', 'moderate', 'low', 'info', 'unknown'] as const;

export interface Finding {
  readonly severity: (typeof severityOrder)[number];
  readonly name: string;
  readonly id: string;
  readonly fix?: string;
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new InputError('Invalid pnpm audit or Trivy JSON structure.');
  }
  return value as Record<string, unknown>;
}

function finding(value: unknown): Finding {
  const item = object(value);
  const severity = severityOrder.find((level) => level !== 'unknown' && level === item['severity']);
  const name = item['module_name'];
  const id = item['github_advisory_id'] ?? item['id'];
  if (
    !severity ||
    typeof name !== 'string' ||
    !name.trim() ||
    !((typeof id === 'string' && id.trim()) || Number.isSafeInteger(id))
  ) {
    throw new InputError('Incomplete pnpm audit advisory.');
  }
  return { severity, name, id: String(id) };
}

/**
 * Fail closed on registry errors and empty scans.
 * Counts can include several vulnerable paths to the same package.
 */
export function parseAudit(data: unknown): Finding[] {
  const report = object(data);
  const metadata = object(report['metadata']);
  const total = metadata['totalDependencies'];
  if ('error' in report || typeof total !== 'number' || !Number.isSafeInteger(total) || total < 1) {
    throw new InputError('The pnpm audit report does not confirm a completed scan.');
  }
  const counts = object(metadata['vulnerabilities']);
  const findings = Object.values(object(report['advisories'])).map(finding);
  for (const level of severityOrder) {
    if (level === 'unknown') continue;
    const count = counts[level];
    const described = findings.filter((item) => item.severity === level).length;
    if (
      typeof count !== 'number' ||
      !Number.isSafeInteger(count) ||
      count < described ||
      (count > 0 && !described)
    ) {
      throw new InputError('Inconsistent pnpm audit severity counts.');
    }
  }
  return findings.toSorted(bySeverity);
}

function bySeverity(a: Finding, b: Finding): number {
  return severityOrder.indexOf(a.severity) - severityOrder.indexOf(b.severity);
}

const trivyLevels = {
  CRITICAL: 'critical',
  HIGH: 'high',
  MEDIUM: 'moderate',
  LOW: 'low',
  UNKNOWN: 'unknown',
} as const;

/** Parse only a completed Trivy scan of the lockfile with runtime packages. */
export function parseTrivy(data: unknown): Finding[] {
  const report = object(data);
  const results = report['Results'];
  if (report['SchemaVersion'] !== 2 || !Array.isArray(results) || results.length !== 1) {
    throw new InputError('Expected one Trivy lockfile result.');
  }
  const target = object(results[0]);
  const packages = target['Packages'];
  const vulnerabilities = target['Vulnerabilities'] ?? [];
  if (
    target['Type'] !== 'pnpm' ||
    target['Target'] !== 'pnpm-lock.yaml' ||
    !Array.isArray(packages) ||
    !packages.some((pkg) => object(pkg)['Name'] === 'permitio') ||
    !Array.isArray(vulnerabilities)
  ) {
    throw new InputError("Trivy did not scan this plugin's pnpm lockfile.");
  }
  return vulnerabilities
    .map((value): Finding => {
      const item = object(value);
      const name = item['PkgName'];
      const id = item['VulnerabilityID'];
      const level = item['Severity'];
      const fix = item['FixedVersion'] ?? '';
      if (
        typeof name !== 'string' ||
        !name.trim() ||
        typeof id !== 'string' ||
        !id.trim() ||
        typeof level !== 'string' ||
        !Object.hasOwn(trivyLevels, level) ||
        typeof fix !== 'string'
      ) {
        throw new InputError('Incomplete Trivy advisory.');
      }
      return { name, id, severity: trivyLevels[level as keyof typeof trivyLevels], fix };
    })
    .toSorted(bySeverity);
}
