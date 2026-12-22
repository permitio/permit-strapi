import type { ResourceMappings } from '#admin/api/types';

/** Adds or removes a name. Repeating the same change has no further effect. */
export function withName(names: string[], name: string, isIncluded: boolean): string[] {
  const others = names.filter((item) => item !== name);
  return isIncluded ? [...others, name] : others;
}

export const namesFingerprint = (names: string[]) => JSON.stringify([...names].toSorted());

/** Ignores the order of fields and types, and types without fields. */
export function mappingsFingerprint(mappings: ResourceMappings): string {
  return JSON.stringify(
    Object.entries(mappings)
      .filter(([, names]) => names.length > 0)
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([uid, names]) => [uid, namesFingerprint(names)]),
  );
}
