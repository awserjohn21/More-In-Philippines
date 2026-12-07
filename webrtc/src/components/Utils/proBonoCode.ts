import api from './apiClient';

const CROCKFORD = /^[0-9A-HJKMNP-TV-Z]{16}$/;
const LEGACY_HEX = /^[0-9A-F]{64}$/;

/** Same folding the backend applies: uppercase, no spaces/dashes, O to 0, I and L to 1. */
export function normaliseProBonoCode(raw: string): string {
  return raw.replace(/[\s-]/g, '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
}

/** `XXXX-XXXX-XXXX-XXXX`, or a legacy 64-hex code (still redeemable). */
export function isProBonoCodeFormat(raw: string): boolean {
  const n = normaliseProBonoCode(raw);
  return CROCKFORD.test(n) || LEGACY_HEX.test(n);
}

/** The four boxes of the in-app code entry. Dashes keep a half-typed box in its place. */
export function proBonoChunks(code: string): string[] {
  const parts = code.includes('-') ? code.split('-') : (normaliseProBonoCode(code).match(/.{1,4}/g) ?? []);
  return [0, 1, 2, 3].map((i) => normaliseProBonoCode(parts[i] ?? '').slice(0, 4));
}

/**
 * What typing or pasting `raw` into box `index` makes of the code, and which box to focus next.
 * A whole code fills every box wherever it lands; a shorter paste flows on into the next boxes; a
 * legacy 64-character code is kept whole, since it cannot fit the boxes.
 */
export function typeIntoChunk(code: string, index: number, raw: string): { code: string; focus: number } {
  const typed = normaliseProBonoCode(raw).replace(/[^0-9A-Z]/g, '');
  if (typed.length > 16) return { code: typed, focus: 3 };
  const chunks = proBonoChunks(code);
  if (typed.length <= 4) {
    chunks[index] = typed;
    return { code: chunks.join('-'), focus: typed.length === 4 && index < 3 ? index + 1 : index };
  }
  const start = typed.length === 16 ? 0 : index;
  let rest = typed;
  let last = start;
  for (let i = start; i < 4 && rest; i++) {
    chunks[i] = rest.slice(0, 4);
    rest = rest.slice(4);
    last = i;
  }
  return { code: chunks.join('-'), focus: last };
}

export interface ProBonoCodeView {
  id: number;
  lawyer_id: number;
  valid_month: number;
  valid_year: number;
  is_used: boolean;
  /** Null when the server cannot recompute it. */
  code: string | null;
}

/** The caller's own codes: a client's unused reserved codes, or a lawyer's issued ones. */
export async function fetchMyProBonoCodes(lawyerId?: number): Promise<ProBonoCodeView[]> {
  const res = await api.get<ProBonoCodeView[]>('/probono/codes', {
    params: lawyerId === undefined ? undefined : { lawyer_id: lawyerId },
  });
  return res.data;
}
