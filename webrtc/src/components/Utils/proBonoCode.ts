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
