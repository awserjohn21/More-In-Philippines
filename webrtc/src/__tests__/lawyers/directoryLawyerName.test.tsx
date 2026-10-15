import { directoryLawyerName } from '../../components/Utils/npubDisplay';

const NPUB_A = 'npub1aaaaaaaaaaaaaaaaaaaaaaaaaaaa';

describe('directoryLawyerName', () => {
  it('prefers the stored Nostr name, then the verified name', () => {
    expect(directoryLawyerName({ npub: NPUB_A, nostr_display_name: 'Atty. Reyes', verified_name: 'Maria Reyes' })).toBe('Atty. Reyes');
    expect(directoryLawyerName({ npub: NPUB_A, nostr_display_name: null, verified_name: 'Jose Cruz' })).toBe('Jose Cruz');
  });

  it('falls back to a truncated npub when no name is known', () => {
    expect(directoryLawyerName({ npub: NPUB_A })).toBe(`${NPUB_A.slice(0, 8)}…${NPUB_A.slice(-5)}`);
  });
});
