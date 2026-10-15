/** Shared pieces of the Nostr organization directory (kind 30778 entries, kind 30779 list). */

export const ORG_ENTRY_KIND = 30778;
export const ORG_LIST_KIND = 30779;
export const ORG_LIST_D = 'organizations';

export interface OrgDirectoryInfo {
  maintainer_pubkey: string | null;
  host_pubkey: string | null;
  relays: string[];
  entry_kind: number;
  list_kind: number;
  list_d: string;
  listed: string[];
  own: string | null;
}

export interface OrgEntry {
  slug: string;
  coord: string;
  name: string;
  url: string;
  about: string;
  picture: string;
  createdAt: number;
}

interface NostrEventLike {
  kind: number;
  pubkey: string;
  created_at: number;
  tags: string[][];
  content: string;
}

const MAX_NAME = 80;
const MAX_ABOUT = 400;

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

export const orgCoord = (maintainer: string, slug: string) => `${ORG_ENTRY_KIND}:${maintainer}:${slug}`;

/** The slug of a coordinate that belongs to this maintainer, else null. */
export function slugOfCoord(coord: string, maintainer: string): string | null {
  const prefix = `${ORG_ENTRY_KIND}:${maintainer}:`;
  if (!coord.startsWith(prefix)) return null;
  const slug = coord.slice(prefix.length);
  return slug && !slug.includes(':') ? slug : null;
}

/** Validates one kind-30778 event; null unless it is the maintainer's and parses as an org. */
export function parseOrgEvent(ev: NostrEventLike, maintainer: string): OrgEntry | null {
  if (ev.kind !== ORG_ENTRY_KIND || ev.pubkey !== maintainer) return null;
  const slug = ev.tags.find((t) => t[0] === 'd')?.[1];
  if (!slug) return null;
  try {
    const c = JSON.parse(ev.content);
    const name = typeof c?.name === 'string' ? c.name.trim().slice(0, MAX_NAME) : '';
    if (!name) return null;
    return {
      slug,
      coord: orgCoord(maintainer, slug),
      name,
      url: safeHttpUrl(c.url) ?? '',
      about: typeof c.about === 'string' ? c.about.trim().slice(0, MAX_ABOUT) : '',
      picture: safeHttpUrl(c.picture) ?? '',
      createdAt: ev.created_at,
    };
  } catch {
    return null;
  }
}

/** Newest event per d-tag wins (relays can hold several revisions). */
export function newestPerSlug(events: NostrEventLike[], maintainer: string): Map<string, OrgEntry> {
  const out = new Map<string, OrgEntry>();
  for (const ev of events) {
    const e = parseOrgEvent(ev, maintainer);
    if (!e) continue;
    const prev = out.get(e.slug);
    if (!prev || e.createdAt > prev.createdAt) out.set(e.slug, e);
  }
  return out;
}

/** Resolves with `fallback` if the promise has not settled in `ms`. */
export function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      () => { clearTimeout(t); resolve(fallback); },
    );
  });
}
