export const CLOUD_PDP_URL = 'https://cloudpdp.api.permit.io';

/** Permit's hosted PDP, in any region. It evaluates RBAC and ReBAC, not ABAC. */
export function isCloudPdp(pdpUrl: string): boolean {
  if (!URL.canParse(pdpUrl)) return false;
  const { hostname } = new URL(pdpUrl);
  return hostname.startsWith('cloudpdp.') && hostname.endsWith('.permit.io');
}

export function isHttpUrl(value: string): boolean {
  return URL.canParse(value) && /^https?:$/u.test(new URL(value).protocol);
}
