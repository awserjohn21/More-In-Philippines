export type ProbeResult = 'ok' | 'blocked' | 'unreachable';
export type CopyChoice = { url: string } | { reason: 'blocked' | 'unreachable' };

/**
 * Asks Google whether it would serve this copy right now, without downloading it. A HEAD on the
 * Drive API answers 200 for a copy it serves and 403 for one whose download is paused; a ranged
 * GET cannot tell them apart, because Drive still serves a few bytes of a paused file.
 */
export async function probeCopy(url: string, fetchImpl: typeof fetch = fetch, timeoutMs = 4000): Promise<ProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'HEAD',
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
    return res.ok ? 'ok' : 'blocked';
  } catch {
    return 'unreachable';
  } finally {
    clearTimeout(timer);
  }
}

export async function findWorkingCopy(urls: readonly string[], probe: (url: string) => Promise<ProbeResult>): Promise<CopyChoice> {
  let answered = false;
  for (const url of urls) {
    const result = await probe(url);
    if (result === 'ok') return { url };
    if (result === 'blocked') answered = true;
  }
  return { reason: answered ? 'blocked' : 'unreachable' };
}

// Random order spreads a busy day's downloads over every copy instead of using up the first.
export function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// A link with no Referer, clicked from script: Drive shows its warning page to a request that
// names the site it came from, and window.location would send one.
export function startDownload(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.referrerPolicy = 'no-referrer';
  a.rel = 'noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
