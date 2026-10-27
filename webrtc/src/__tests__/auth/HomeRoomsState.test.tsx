import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';

import CHome from '../../components/Client/Home';
import AppTopBar from '../../components/Client/AppTopBar';
import api from '../../components/Utils/apiClient';
import { lightTheme } from '../../theme';

// LawyerCard renders under MUI's theme; no custom palette extension is needed
// here (unlike Stage 3 Phase B's earlier practice-area-accent attempt), but
// keep the real theme so styling doesn't diverge from production.
//
// AppTopBar now lives in a persistent layout route (ClientLayout, Routes.tsx)
// rather than being self-rendered by CHome — render them together to match.
const renderHome = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <AppTopBar activeTab="home" />
        <CHome />
      </MemoryRouter>
    </ThemeProvider>
  );

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

// config/api.ts reads import.meta.env (Vite-only syntax) at module scope, which
// ts-jest can't transform. Home.tsx now transitively imports it via BookingModal
// (for PAYWALL_SERVER_URL) — mock it so the real file (and its import.meta) never loads.
// STUN_ICE_SERVERS/PEER_CONFIG are here because AppTopBar transitively imports
// Utils/iceServers.ts, which spreads STUN_ICE_SERVERS at module scope — an empty
// list is fine since these tests never open a peer connection.
jest.mock('../../config/api', () => ({
  PAYWALL_SERVER_URL: 'http://localhost:8084',
  STUN_ICE_SERVERS: [],
  PEER_CONFIG: { config: { iceCandidatePoolSize: 0 } },
}));

// AppCalendar pulls in @event-calendar/core, a Svelte-based ESM package Jest can't
// parse (same pre-existing issue AppCalendar.test.tsx works around). These tests
// don't exercise BookingModal's calendar, so a lightweight stub is enough.
jest.mock('../../components/Calendar/AppCalendar', () => ({
  __esModule: true,
  default: () => null,
}));

// JoinSessionPreview transitively imports DeviceSettingsDialog, which pulls in
// @sapphi-red/web-noise-suppressor (references AudioWorkletNode, unavailable in
// jsdom). These tests don't exercise the join-preview dialog.
jest.mock('../../components/Video/JoinSessionPreview', () => ({
  __esModule: true,
  default: () => null,
}));

// The dashboard resolves profiles through `fetchMetadata` (cached, user-configured relays)
// rather than opening its own SimplePool, so that is what is mocked for the roster. The
// nostr-tools mock below stays for `useMyConsultations`, which still subscribes directly.
// nip19.decode maps 'npub1<id>' -> 'pk_<id>', and convertToHex mirrors it.
jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({
    // Takes no parameters on purpose: nothing here drives the subscription. The roster now
    // resolves through the cached reader, so this mock only has to exist and be closeable.
    subscribeMany: jest.fn().mockImplementation(() => {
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
}));

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiErrorCode: jest.fn(() => undefined),
}));

const FIXTURE_LAWYERS = [
  { id: 1, npub: 'npub1sarah', name: 'Sarah Martinez' },
  { id: 2, npub: 'npub1james', name: 'James Chen' },
  { id: 3, npub: 'npub1michelle', name: 'Michelle Williams' },
  { id: 4, npub: 'npub1robert', name: 'Robert Johnson' },
];

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  DEFAULT_RELAYS: [],
  // Pure string helper, so the real one: Home.tsx runs every roster bio through it, and a mock
  // missing it crashed the roster render (and every test that waits on it) with "not a function".
  sanitizeBio: jest.requireActual('../../components/Utils/NostrUtilsGlobal').sanitizeBio,
  convertToHex: (npub: string) => npub.replace('npub1', 'pk_'),
  // Single lookups (the top bar's own name) resolve nothing; the roster must come through the
  // batch reader, one relay round trip instead of one per lawyer.
  fetchMetadata: () => Promise.resolve(null),
  fetchMetadataMany: (hexes: string[]) => {
    const found = new Map<string, { display_name: string }>();
    for (const hex of hexes) {
      const match = FIXTURE_LAWYERS.find((l) => l.npub.replace('npub1', 'pk_') === hex);
      // `display_name`, the key both publish paths actually write — the dashboard used to read
      // only `displayName` and so showed a raw npub for every extension-signed profile.
      if (match) found.set(hex, { display_name: match.name });
    }
    return Promise.resolve(found);
  },
}));

// Not what these tests are about: hand back the seeded vocabulary instead of letting the hook
// hit an API mock that (deliberately) rejects any URL it was not told about.
jest.mock('../../components/Utils/practiceAreas', () => ({
  ...jest.requireActual('../../components/Utils/practiceAreas'),
  usePracticeAreas: () => ({
    areas: jest.requireActual('../../test/practiceAreasFixture').PRACTICE_AREAS_FIXTURE,
    loading: false,
    error: false,
  }),
}));

const mockedApi = api as unknown as { get: jest.Mock };

describe('Client home dashboard', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    // Home.tsx caches the roster in sessionStorage across mounts — clear it so
    // tests don't leak cached data between each other (jsdom doesn't reset
    // storage between tests within the same file).
    sessionStorage.clear();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      }
      if (url === '/db_api/lawyers') {
        return Promise.resolve({ data: FIXTURE_LAWYERS.map(l => ({ id: l.id, npub: l.npub })) });
      }
      if (url === '/db_api/my_client_bookings') {
        return Promise.resolve({ data: [] });
      }
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });
  });

  it('fetches and displays the user display name', async () => {
    renderHome();

    await waitFor(() => {
      expect(mockedApi.get).toHaveBeenCalledWith('/db_api/user');
    });

    expect(await screen.findByText('Hi, Alice')).toBeInTheDocument();
  });

  it('falls back to a truncated npub when display name is missing', async () => {
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1clientlonglonglong' } } });
      }
      return Promise.resolve({ data: [] });
    });

    renderHome();

    expect(await screen.findByText('Hi, npub1cli')).toBeInTheDocument();
  });

  it('keeps a lawyer\'s legal name when the relay profile arrives with a different name', async () => {
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      }
      if (url === '/db_api/lawyers') {
        return Promise.resolve({
          data: FIXTURE_LAWYERS.map((l) =>
            l.id === 4 ? { id: l.id, npub: l.npub, verified_name: 'Roberto J. Legal' } : { id: l.id, npub: l.npub },
          ),
        });
      }
      if (url === '/db_api/my_client_bookings') {
        return Promise.resolve({ data: [] });
      }
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });

    renderHome();

    // The relay answers "Robert Johnson" for this lawyer. Another lawyer's relay name landing
    // proves the enrichment finished, so a replaced legal name could not still be on its way.
    const roster = await screen.findByTestId('lawyer-roster');
    expect(await within(roster).findByText('Atty. Sarah Martinez')).toBeInTheDocument();
    expect(within(roster).getByText('Atty. Roberto J. Legal')).toBeInTheDocument();
    expect(within(roster).queryByText('Atty. Robert Johnson')).not.toBeInTheDocument();
  });

  it('falls back to "User" when the display name request fails', async () => {
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') return Promise.reject(new Error('network failure'));
      return Promise.resolve({ data: [] });
    });

    renderHome();

    expect(await screen.findByText('Hi, User')).toBeInTheDocument();
  });

  it('shows the full lawyer roster once Nostr profiles resolve', async () => {
    renderHome();

    const roster = await screen.findByTestId('lawyer-roster');

    expect(await within(roster).findByText('Atty. Sarah Martinez')).toBeInTheDocument();
    expect(within(roster).getByText('Atty. James Chen')).toBeInTheDocument();
    expect(within(roster).getByText('Atty. Michelle Williams')).toBeInTheDocument();
    expect(within(roster).getByText('Atty. Robert Johnson')).toBeInTheDocument();
    expect(screen.getByText((text) => text.includes('4 attorneys'))).toBeInTheDocument();
  });

  it('shows an empty state when no lawyers are returned', async () => {
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      if (url === '/db_api/lawyers') return Promise.resolve({ data: [] });
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });

    renderHome();

    expect(await screen.findByText('No lawyers available right now.')).toBeInTheDocument();
  });

  it('enables every practice-area filter chip, since the backend can filter by specialization', async () => {
    // This used to assert the opposite. The chips were disabled while there was nothing to
    // filter on, and the assertion outlived that: practice-area filtering is now backed by
    // GET /db_api/lawyers?specialization= against the lawyer_practice_areas table, and
    // FilterBar deliberately renders every chip without a `disabled` prop.
    renderHome();

    expect(await screen.findByRole('button', { name: 'All Attorneys' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Litigation' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Corporate & M&A' })).toBeEnabled();
  });

  it('re-queries the roster by specialization when a practice area is picked', async () => {
    // The behaviour the enabled chips are *for* — without this, re-enabling them would pass
    // the test above while doing nothing.
    renderHome();

    await screen.findByRole('button', { name: 'All Attorneys' });
    fireEvent.click(screen.getByRole('button', { name: 'Litigation' }));

    // The slug is mapped through PRACTICE_AREA_LABELS to the label Postgres actually
    // stores, so the request carries 'Litigation', not 'litigation'.
    await waitFor(() => {
      expect(mockedApi.get).toHaveBeenCalledWith('/db_api/lawyers', {
        params: { specialization: 'Litigation' },
      });
    });
  });

  it('shows the upcoming consultation ribbon when a ready consultation exists', async () => {
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      }
      if (url === '/db_api/lawyers') {
        return Promise.resolve({ data: FIXTURE_LAWYERS.map(l => ({ id: l.id, npub: l.npub })) });
      }
      if (url === '/db_api/my_client_bookings') {
        const now = Date.now();
        return Promise.resolve({
          data: [{
            id: 1, lawyer_id: 1, lawyer_npub: 'npub1sarah',
            start_time: new Date(now - 2 * 60_000).toISOString(),
            end_time: new Date(now + 40 * 60_000).toISOString(),
            status: 'booked', reason: null, attorney_confirmed: true,
          }],
        });
      }
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });

    renderHome();

    const ribbon = await screen.findByTestId('upcoming-ribbon');
    expect(within(ribbon).getByText('Upcoming video conference')).toBeInTheDocument();
    expect(within(ribbon).getByRole('button', { name: 'Join now' })).toBeInTheDocument();
  });

  // Regression test: the "My Consultations" strip previews what's coming up, not
  // history — a completed booking must not leak into this strip unfiltered. Uses real
  // /db_api/my_client_bookings data (the strip no longer renders any mock/sample rows).
  it('excludes completed and cancelled consultations from the "My Consultations" preview strip', async () => {
    // Real bookings now, not seed data. Times are relative so useMyConsultations'
    // classifier resolves the same way whenever the suite runs; names are the
    // pre-enrichment npub placeholders, since Nostr enrichment is async and this test
    // is about which rows appear, not what they are eventually called.
    const now = Date.now();
    const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      }
      if (url === '/db_api/lawyers') {
        return Promise.resolve({ data: FIXTURE_LAWYERS.map(l => ({ id: l.id, npub: l.npub })) });
      }
      if (url === '/db_api/my_client_bookings') {
        return Promise.resolve({
          data: [
            // ready — started a minute ago, still running
            { id: 1, lawyer_id: 11, lawyer_npub: 'npub1alpha00000000000alpha',
              start_time: iso(-60_000), end_time: iso(59 * 60_000),
              status: 'booked', reason: null, attorney_confirmed: true,
              pending_reschedule: null, pending_refund: null },
            // upcoming
            { id: 2, lawyer_id: 12, lawyer_npub: 'npub1bravo00000000000bravo',
              start_time: iso(2 * 3_600_000), end_time: iso(3 * 3_600_000),
              status: 'booked', reason: null, attorney_confirmed: true,
              pending_reschedule: null, pending_refund: null },
            // completed — must NOT reach the strip
            { id: 3, lawyer_id: 13, lawyer_npub: 'npub1delta00000000000delta',
              start_time: iso(-3 * 3_600_000), end_time: iso(-2 * 3_600_000),
              status: 'booked', reason: null, attorney_confirmed: true,
              pending_reschedule: null, pending_refund: null },
            // cancelled — must NOT reach the strip either, regardless of timing
            { id: 4, lawyer_id: 14, lawyer_npub: 'npub1cancelcancelcancelcancel',
              start_time: iso(2 * 3_600_000), end_time: iso(3 * 3_600_000),
              status: 'cancelled', reason: null, attorney_confirmed: true,
              pending_reschedule: null, pending_refund: null },
          ],
        });
      }
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });

    renderHome();

    const strip = await screen.findByTestId('my-consultations-strip');
    await waitFor(() => {
      expect(within(strip).getByText('npub1alp…alpha')).toBeInTheDocument();
    });
    expect(within(strip).getByText('npub1bra…bravo')).toBeInTheDocument();
    expect(within(strip).queryByText('npub1del…delta')).not.toBeInTheDocument();
    expect(within(strip).queryByText('npub1can…ancel')).not.toBeInTheDocument();
  });

  // The strip used to be a permanent horizontal scroller, so the dashboard carried a
  // scrollbar however few consultations there were. It now previews a fixed number and
  // hands the rest to the Consultations page.
  it('caps the preview strip and offers the remainder as a link to the Consultations page', async () => {
    const now = Date.now();
    const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();
    const npubs = ['alpha', 'bravo', 'charl', 'delta', 'echoo'];
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      }
      if (url === '/db_api/lawyers') {
        return Promise.resolve({ data: FIXTURE_LAWYERS.map(l => ({ id: l.id, npub: l.npub })) });
      }
      if (url === '/db_api/my_client_bookings') {
        // Five upcoming, each an hour further out than the last.
        return Promise.resolve({
          data: npubs.map((tag, i) => ({
            id: 100 + i,
            lawyer_id: 20 + i,
            lawyer_npub: `npub1${tag}00000000000${tag}`,
            start_time: iso((i + 2) * 3_600_000),
            end_time: iso((i + 3) * 3_600_000),
            status: 'booked',
            reason: null,
            attorney_confirmed: true,
          })),
        });
      }
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });

    renderHome();

    const strip = await screen.findByTestId('my-consultations-strip');
    await waitFor(() => {
      expect(within(strip).getByText('npub1alp…alpha')).toBeInTheDocument();
    });
    // Three shown, the last two deferred.
    expect(within(strip).getByText('npub1bra…bravo')).toBeInTheDocument();
    expect(within(strip).getByText('npub1cha…charl')).toBeInTheDocument();
    expect(within(strip).queryByText('npub1del…delta')).not.toBeInTheDocument();
    expect(within(strip).queryByText('npub1ech…echoo')).not.toBeInTheDocument();

    fireEvent.click(within(strip).getByText('2 more consultations →'));
    expect(mockNavigate).toHaveBeenCalledWith('/consultations');
  });

  describe('roster session cache', () => {
    it('renders instantly from the session cache, skipping the loading state', async () => {
      sessionStorage.setItem(
        'clientDashboardLawyers',
        JSON.stringify([{ id: '9', name: 'Cached Attorney', image: '' }])
      );
      // Hold the background refresh pending so the cached render is observable
      // instead of racing past it (jsdom resolves mocked promises near-instantly).
      mockedApi.get.mockImplementation((url: string) => {
        if (url === '/db_api/user') {
          return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
        }
        if (url === '/db_api/lawyers') return new Promise(() => {});
        return Promise.reject(new Error(`unexpected url: ${url}`));
      });

      renderHome();

      // The cached roster should appear immediately — no "Loading…" count text.
      expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
      const roster = await screen.findByTestId('lawyer-roster');
      expect(within(roster).getByText('Atty. Cached Attorney')).toBeInTheDocument();
    });

    // Regression test: JSON.stringify(Infinity) === "null". Lawyers without a
    // geohash get distance: Infinity during the live sort; if that ever leaked
    // into the cache unsanitized, reloading (e.g. logout -> login) would read
    // back distance: null and crash `.toFixed()` on render.
    it('does not crash when a cached lawyer has a null distance', async () => {
      sessionStorage.setItem(
        'clientDashboardLawyers',
        JSON.stringify([{ id: '9', name: 'No Geohash Attorney', image: '', distance: null }])
      );
      mockedApi.get.mockImplementation((url: string) => {
        if (url === '/db_api/user') {
          return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
        }
        if (url === '/db_api/lawyers') return new Promise(() => {});
        return Promise.reject(new Error(`unexpected url: ${url}`));
      });

      renderHome();

      const roster = await screen.findByTestId('lawyer-roster');
      expect(within(roster).getByText('Atty. No Geohash Attorney')).toBeInTheDocument();
      expect(within(roster).queryByText(/km away/)).not.toBeInTheDocument();
    });

    it('persists the roster to sessionStorage once fetched', async () => {
      renderHome();

      const roster = await screen.findByTestId('lawyer-roster');
      await within(roster).findByText('Atty. Sarah Martinez');

      const cached = JSON.parse(sessionStorage.getItem('clientDashboardLawyers') ?? '[]');
      expect(cached.some((l: { name: string }) => l.name === 'Sarah Martinez')).toBe(true);
    });

    it('does not cache the still-filtered roster when "All" is clicked before the refetch resolves (P12 regression)', async () => {
      let allFetchCount = 0;
      mockedApi.get.mockImplementation((url: string, config?: { params?: { specialization?: string } }) => {
        if (url === '/db_api/user') {
          return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
        }
        if (url === '/db_api/lawyers') {
          if (config?.params?.specialization === 'Litigation') {
            return Promise.resolve({ data: FIXTURE_LAWYERS.slice(0, 2).map(l => ({ id: l.id, npub: l.npub })) });
          }
          allFetchCount += 1;
          if (allFetchCount === 1) {
            return Promise.resolve({ data: FIXTURE_LAWYERS.map(l => ({ id: l.id, npub: l.npub })) });
          }
          // The unfiltered refetch triggered by clicking "All Attorneys" again -- held
          // pending so the race window is observable instead of racing past it.
          return new Promise(() => {});
        }
        if (url === '/db_api/my_client_bookings') return Promise.resolve({ data: [] });
        return Promise.reject(new Error(`unexpected url: ${url}`));
      });

      renderHome();

      const roster = await screen.findByTestId('lawyer-roster');
      await within(roster).findByText('Atty. Sarah Martinez');

      fireEvent.click(screen.getByRole('button', { name: 'Litigation' }));
      await waitFor(() => {
        expect(within(roster).queryByText('Atty. Robert Johnson')).not.toBeInTheDocument();
      });

      // Clicking "All" flips selectedArea on this same render while `lawyers` still holds
      // the 2-lawyer filtered list from just above -- fireEvent flushes synchronous effects
      // via act() before returning, which is exactly the window the bug lived in, so the
      // assertion below reads sessionStorage without awaiting anything first.
      fireEvent.click(screen.getByRole('button', { name: 'All Attorneys' }));

      const cached = JSON.parse(sessionStorage.getItem('clientDashboardLawyers') ?? '[]');
      expect(cached).toHaveLength(4);
    });
  });
});
