import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import LawyersPage from '../../components/Client/Lawyers/lawyers';
import api from '../../components/Utils/apiClient';
import { profileRelays } from '../../components/Utils/NostrUtilsGlobal';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => jest.fn(),
}));

type Handlers = { onevent: (ev: unknown) => void; oneose: () => void };
let capturedHandlers: Handlers | null = null;
let capturedRelays: string[] | null = null;

jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({
    subscribeMany: jest.fn().mockImplementation((relays: string[], _filter: unknown, handlers: Handlers) => {
      capturedRelays = relays;
      capturedHandlers = handlers;
      return { close: jest.fn() };
    }),
    close: jest.fn(),
  })),
  nip19: {
    decode: jest.fn().mockImplementation((npub: string) => ({
      type: 'npub',
      data: npub.replace('npub1', 'pk_'),
    })),
  },
  kinds: { Metadata: 0 },
}));

// Dead and slow relays are dropped by ranking; this suite is about which relays are *asked*.
jest.mock('../../components/Utils/relayScoring', () => ({
  rankRelays: jest.fn(async (_pool: unknown, urls: string[]) => urls),
}));

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('../../components/Utils/practiceAreas', () => ({
  ...jest.requireActual('../../components/Utils/practiceAreas'),
  usePracticeAreas: () => ({
    areas: jest.requireActual('../../test/practiceAreasFixture').PRACTICE_AREAS_FIXTURE,
    loading: false,
    error: false,
  }),
}));

const mockedApi = api as unknown as { get: jest.Mock };

const profile = (name: string, created_at: number) => ({
  pubkey: 'pk_alice',
  content: JSON.stringify({ display_name: name }),
  kind: 0,
  id: `id_${created_at}`,
  created_at,
  tags: [],
  sig: '',
});

beforeEach(() => {
  capturedHandlers = null;
  capturedRelays = null;
  mockedApi.get.mockResolvedValue({ status: 200, data: [{ id: 1, npub: 'npub1alice' }] });
  Object.defineProperty(global.navigator, 'geolocation', {
    configurable: true,
    value: { watchPosition: jest.fn(() => 1), clearWatch: jest.fn() },
  });
});

describe('LawyersPage profile lookup', () => {
  it('asks every reachable profile relay, not a fastest-three slice', async () => {
    render(<MemoryRouter><LawyersPage /></MemoryRouter>);

    await waitFor(() => expect(capturedRelays).not.toBeNull());

    expect(capturedRelays).toEqual(profileRelays());
    expect(capturedRelays!.length).toBeGreaterThan(3);
  });

  it('keeps the newest profile when an older one arrives afterwards', async () => {
    render(<MemoryRouter><LawyersPage /></MemoryRouter>);
    await waitFor(() => expect(capturedHandlers).not.toBeNull());

    act(() => { capturedHandlers!.onevent(profile('Newer Name', 20)); });
    act(() => { capturedHandlers!.onevent(profile('Older Name', 10)); });
    await act(async () => { capturedHandlers!.oneose(); });

    await waitFor(() => expect(screen.getAllByText('Newer Name').length).toBeGreaterThan(0));
    expect(screen.queryByText('Older Name')).not.toBeInTheDocument();
  });
});
