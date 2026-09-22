import { placeholderNameFor } from '../../components/Utils/SessionUserName';

describe('placeholderNameFor', () => {
  it('stands in for a key-only account', () => {
    expect(placeholderNameFor('npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqn8x4qp')).toBe('Client n8x4qp');
  });

  it('is stable for the same key', () => {
    const npub = 'npub1abcdefghijklmnop';
    expect(placeholderNameFor(npub)).toBe(placeholderNameFor(npub));
  });

  it('distinguishes two unnamed clients, which is the whole point of the suffix', () => {
    expect(placeholderNameFor('npub1aaaaaa')).not.toBe(placeholderNameFor('npub1bbbbbb'));
  });

  it('returns empty for a missing key so the caller falls back to asking', () => {
    expect(placeholderNameFor(undefined)).toBe('');
    expect(placeholderNameFor(null)).toBe('');
    expect(placeholderNameFor('   ')).toBe('');
  });
});
