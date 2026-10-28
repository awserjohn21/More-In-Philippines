/** Shared pieces of the public organizations list, served by `GET /api/federation/summary`. */

export interface SummaryOrg {
  coord: string;
  slug: string;
  name: string;
  url: string;
  picture: string | null;
  verified_by_count: number;
  verified_by_us: boolean;
  is_self: boolean;
}

export interface FederationSummary {
  host: { name: string | null; url: string | null; picture: string | null; coord: string | null };
  orgs: SummaryOrg[];
}

/** Returns the URL only when it is plain http(s); anything else (javascript:, data:) is dropped. */
export function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Host part of a site address, for display under the name. */
export function siteHost(raw: string): string {
  try {
    return new URL(raw).host;
  } catch {
    return raw;
  }
}

/** Most verifications first, then by name. */
export function byVerificationsThenName(a: SummaryOrg, b: SummaryOrg): number {
  return b.verified_by_count - a.verified_by_count || a.name.localeCompare(b.name);
}
