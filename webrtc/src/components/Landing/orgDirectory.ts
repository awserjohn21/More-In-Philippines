/** Shared pieces of the Nostr organization directory: maintainer-signed kind-30778 entries. */

export const ORG_ENTRY_KIND = 30778;

/** Public descriptor from `GET /api/org_directory`. */
export interface OrgDirectoryInfo {
  maintainer_pubkey: string | null;
  relays: string[];
  entry_kind: number;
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

/** Suspended/removed entries carry a status tag; a listed entry has none. */
const hasStatusTag = (ev: NostrEventLike) => ev.tags.some((t) => t[0] === 'status');

/** Validates one kind-30778 event; null unless it is the maintainer's, listed, and parses. */
export function parseOrgEvent(ev: NostrEventLike, maintainer: string): OrgEntry | null {
  if (ev.kind !== ORG_ENTRY_KIND || ev.pubkey !== maintainer) return null;
  const slug = ev.tags.find((t) => t[0] === 'd')?.[1];
  if (!slug || hasStatusTag(ev)) return null;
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

/** Newest maintainer event per d-tag wins; if that one is status-tagged the slug is hidden. */
export function newestPerSlug(events: NostrEventLike[], maintainer: string): Map<string, OrgEntry> {
  const newest = new Map<string, NostrEventLike>();
  for (const ev of events) {
    if (ev.kind !== ORG_ENTRY_KIND || ev.pubkey !== maintainer) continue;
    const slug = ev.tags.find((t) => t[0] === 'd')?.[1];
    if (!slug) continue;
    const prev = newest.get(slug);
    if (!prev || ev.created_at > prev.created_at) newest.set(slug, ev);
  }
  const out = new Map<string, OrgEntry>();
  for (const [slug, ev] of newest) {
    const e = parseOrgEvent(ev, maintainer);
    if (e) out.set(slug, e);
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
