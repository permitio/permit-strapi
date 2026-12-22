import type { ContentType, InstanceRole, RebacConfig, RebacSettings } from '#admin/api/types';

const DEFAULT_SETTINGS: RebacSettings = { enabled: false, creatorRole: 'owner' };

/** Keys that Permit accepts. */
const PERMIT_KEY = /^[A-Za-z0-9_-]+$/u;
const KEY_RULE = 'Use only letters, numbers, hyphens and underscores.';

export const rebacSettings = (config: RebacConfig, uid: string) => config[uid] ?? DEFAULT_SETTINGS;

const settingsFingerprint = ({ enabled, creatorRole, assignCreatorRole = false }: RebacSettings) =>
  JSON.stringify([enabled, creatorRole.trim(), assignCreatorRole]);

/** Settings that say the same as the defaults count as absent. */
export function rebacFingerprint(config: RebacConfig): string {
  const defaults = settingsFingerprint(DEFAULT_SETTINGS);
  return JSON.stringify(
    Object.entries(config)
      .map(([uid, settings]) => [uid, settingsFingerprint(settings)] as const)
      .filter(([, settings]) => settings !== defaults)
      .toSorted(([a], [b]) => a.localeCompare(b)),
  );
}

export const trimCreatorRoles = (config: RebacConfig): RebacConfig =>
  Object.fromEntries(
    Object.entries(config).map(([uid, settings]) => [
      uid,
      { ...settings, creatorRole: settings.creatorRole.trim() },
    ]),
  );

/** What is wrong with a creator role, or null. A role that is not assigned is not checked. */
export function creatorRoleError(settings: RebacSettings): string | null {
  if (!settings.enabled || !settings.assignCreatorRole) return null;
  const key = settings.creatorRole.trim();
  if (!key) return 'Enter the key of the role to assign.';
  return PERMIT_KEY.test(key) ? null : KEY_RULE;
}

/** The content types whose creator role must be corrected before saving. */
export const typesWithInvalidCreatorRole = (config: RebacConfig, contentTypes: ContentType[]) =>
  contentTypes.filter(({ uid }) => creatorRoleError(rebacSettings(config, uid)) !== null);

/** An instance role on screen. The id only tells rows apart and is never sent. */
export interface RoleRow extends InstanceRole {
  id: string;
}

export interface RoleErrors {
  key?: string;
  name?: string;
}

export const rolesFingerprint = (rows: InstanceRole[]) =>
  JSON.stringify(rows.map(({ key, name }) => [key.trim(), name.trim()]));

/** What is wrong with each role, by row id. Rows without a problem are left out. */
export function roleErrors(rows: RoleRow[]): Record<string, RoleErrors> {
  const errors: Record<string, RoleErrors> = {};
  const seen = new Set<string>();
  for (const row of rows) {
    const key = row.key.trim();
    const problems: RoleErrors = {};
    if (!key) problems.key = 'Enter a key.';
    else if (!PERMIT_KEY.test(key)) problems.key = KEY_RULE;
    else if (seen.has(key)) problems.key = 'Another role has this key.';
    if (!row.name.trim()) problems.name = 'Enter a name.';
    seen.add(key);
    if (problems.key || problems.name) errors[row.id] = problems;
  }
  return errors;
}
