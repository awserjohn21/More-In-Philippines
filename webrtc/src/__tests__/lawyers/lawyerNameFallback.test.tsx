import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import LawyerShowcase from '../../components/Client/Lawyers/LawyerShowcase';
import api from '../../components/Utils/apiClient';
import { directoryLawyerName } from '../../components/Utils/npubDisplay';

const mockedApi = api as unknown as { get: jest.Mock };

// No relay ever answers: the card must keep the name the API supplied.
jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({
    subscribeMany: jest.fn().mockReturnValue({ close: jest.fn() }),
    close: jest.fn(),
  })),
  nip19: {
    decode: jest.fn().mockImplementation((npub: string) => ({ type: 'npub', data: `pk_${npub}` })),
  },
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  ...jest.requireActual('../../components/Utils/NostrUtilsGlobal'),
  reachableProfileRelays: jest.fn().mockResolvedValue(['wss://relay.test']),
}));

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

const NPUB_A = 'npub1aaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const NPUB_B = 'npub1bbbbbbbbbbbbbbbbbbbbbbbbbbbb';

describe('lawyer name fallback when no relay profile arrives', () => {
  it('shows the stored Nostr name, then the verified name', async () => {
    mockedApi.get.mockResolvedValue({
      status: 200,
      data: [
        { id: 1, npub: NPUB_A, nostr_display_name: 'Atty. Reyes', verified_name: 'Maria Reyes', specialization: [] },
        { id: 2, npub: NPUB_B, nostr_display_name: null, verified_name: 'Jose Cruz', specialization: [] },
      ],
    });

    render(
      <MemoryRouter>
        <LawyerShowcase />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Atty. Reyes')).toBeInTheDocument();
    expect(screen.getByText('Jose Cruz')).toBeInTheDocument();
    expect(screen.queryByText('Maria Reyes')).not.toBeInTheDocument();
    // Landing cards are a listing only; booking happens after login.
    expect(screen.queryByRole('button', { name: /book/i })).not.toBeInTheDocument();
  });

  it('falls back to a truncated npub when no name is known', () => {
    expect(directoryLawyerName({ npub: NPUB_A })).toBe(`${NPUB_A.slice(0, 8)}…${NPUB_A.slice(-5)}`);
  });
});
