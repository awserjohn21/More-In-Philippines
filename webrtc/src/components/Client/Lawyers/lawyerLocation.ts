import type { Lawyer } from './LawyerCard';

/** One-line place for a card: municipality and region from the profile label, else its address. */
export function lawyerLocation(l: Pick<Lawyer, 'label' | 'address'>): string {
  const parts = [l.label?.municipality, l.label?.sub_region || l.label?.region]
    .map((p) => (typeof p === 'string' ? p.trim() : ''))
    .filter((p, i, a) => p && a.indexOf(p) === i);
  return parts.length ? parts.join(', ') : (l.address ?? '').trim();
}
