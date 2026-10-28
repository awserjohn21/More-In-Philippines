import { render, screen, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import LawyerShowcase from '../../components/Client/Lawyers/LawyerShowcase';
import api from '../../components/Utils/apiClient';
import { directoryLawyerName } from '../../components/Utils/npubDisplay';

const mockedApi = api as unknown as { get: jest.Mock };

// Relays stay silent unless a test fires an event through the captured handlers.
let mockHandlers: { onevent: (ev: unknown) => void } | null = null;
jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({
    subscribeMany: jest.fn().mockImplementation((_relays: string[], _filter: unknown, handlers: { onevent: (ev: unknown) => void }) => {
      mockHandlers = handlers;
      return { close: jest.fn() };
    }),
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
const NPUB_C = 'npub1cccccccccccccccccccccccccccc';
const NPUB_D = 'npub1dddddddddddddddddddddddddddd';

const kind0 = (npub: string, name: string) => ({
  pubkey: `pk_${npub}`,
  created_at: 1,
  content: JSON.stringify({ display_name: name }),
});

describe('lawyer name on the card', () => {
  beforeEach(() => {
    mockHandlers = null;
  });

  it('shows the legal name first, then the stored Nostr name, then the short npub', async () => {
    mockedApi.get.mockResolvedValue({
      status: 200,
      data: [
        { id: 1, npub: NPUB_A, nostr_display_name: 'Atty. Reyes', verified_name: 'Maria Reyes', specialization: [] },
        { id: 2, npub: NPUB_B, nostr_display_name: null, verified_name: 'Jose Cruz', specialization: [] },
        { id: 3, npub: NPUB_C, nostr_display_name: 'Atty. Lim', verified_name: null, specialization: [] },
        { id: 4, npub: NPUB_D, nostr_display_name: null, verified_name: null, specialization: [] },
      ],
    });

    render(
      <MemoryRouter>
        <LawyerShowcase />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Maria Reyes')).toBeInTheDocument();
    expect(screen.getByText('Jose Cruz')).toBeInTheDocument();
    expect(screen.getByText('Atty. Lim')).toBeInTheDocument();
    expect(screen.getByText(directoryLawyerName({ npub: NPUB_D }))).toBeInTheDocument();
    expect(screen.queryByText('Atty. Reyes')).not.toBeInTheDocument();
    // Landing cards are a listing only; booking happens after login.
    expect(screen.queryByRole('button', { name: /book/i })).not.toBeInTheDocument();
  });

  it('keeps the legal name when a relay profile arrives, but a stored Nostr name gives way to it', async () => {
    mockedApi.get.mockResolvedValue({
      status: 200,
      data: [
        { id: 1, npub: NPUB_A, nostr_display_name: 'Atty. Reyes', verified_name: 'Maria Reyes', specialization: [] },
        { id: 3, npub: NPUB_C, nostr_display_name: 'Atty. Lim', verified_name: null, specialization: [] },
      ],
    });

    render(
      <MemoryRouter>
        <LawyerShowcase />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Maria Reyes')).toBeInTheDocument();
    await waitFor(() => expect(mockHandlers).not.toBeNull());

    act(() => {
      mockHandlers!.onevent(kind0(NPUB_A, 'Mia the Great'));
      mockHandlers!.onevent(kind0(NPUB_C, 'Atty. Lim-Tan'));
    });

    expect(await screen.findByText('Atty. Lim-Tan')).toBeInTheDocument();
    expect(screen.getByText('Maria Reyes')).toBeInTheDocument();
    expect(screen.queryByText('Mia the Great')).not.toBeInTheDocument();
  });

  it('falls back to a truncated npub when no name is known', () => {
    expect(directoryLawyerName({ npub: NPUB_A })).toBe(`${NPUB_A.slice(0, 8)}…${NPUB_A.slice(-5)}`);
  });
});
