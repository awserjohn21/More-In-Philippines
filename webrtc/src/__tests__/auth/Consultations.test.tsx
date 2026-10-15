import { render, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';

import ConsultationsPage from '../../components/Client/Consultations';
import api from '../../components/Utils/apiClient';
import { lightTheme } from '../../theme';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

// Captured so a test can simulate a resolved Nostr profile arriving mid-enrichment —
// subscribeMany's real signature takes an onevent/oneose handler object as its third arg.
let capturedHandlers: { onevent?: (ev: { pubkey: string; content: string }) => void; oneose?: () => void } | null = null;

jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({
    subscribeMany: jest.fn().mockImplementation((_relays, _filter, handlers) => {
      capturedHandlers = handlers;
      return { close: jest.fn() };
    }),
    close: jest.fn(),
  })),
  nip19: {
    // Every mock npub below decodes to a distinct fake pubkey so enrichment events
    // can be matched back to the right booking.
    decode: jest.fn((npub: string) => ({ type: 'npub', data: `pk-${npub}` })),
  },
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  DEFAULT_RELAYS: [],
}));

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

// config/api.ts reads import.meta.env (Vite-only syntax) at module scope, which
// ts-jest can't transform. Consultations.tsx transitively imports it via
// Home.tsx -> BookingModal (for PAYWALL_SERVER_URL) — mock it so the real file
// (and its import.meta) never loads.
jest.mock('../../config/api', () => ({
  PAYWALL_SERVER_URL: 'http://localhost:8084',
}));

// AppCalendar pulls in @event-calendar/core, a Svelte-based ESM package Jest can't
// parse (same pre-existing issue AppCalendar.test.tsx works around). This page
// doesn't exercise BookingModal's calendar, so a lightweight stub is enough.
jest.mock('../../components/Calendar/AppCalendar', () => ({
  __esModule: true,
  default: () => null,
}));

// JoinSessionPreview transitively imports DeviceSettingsDialog, which pulls in
// @sapphi-red/web-noise-suppressor (references AudioWorkletNode, unavailable in
// jsdom). This page's tests don't exercise the join-preview dialog.
jest.mock('../../components/Video/JoinSessionPreview', () => ({
  __esModule: true,
  default: () => null,
}));

const mockedApi = api as unknown as { get: jest.Mock };

const renderPage = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <ConsultationsPage />
      </MemoryRouter>
    </ThemeProvider>
  );

/** One ready (started 2 min ago, ends in 40), one upcoming (2 days out), one
 *  completed (5 days ago) — computed off the real clock at test time rather than
 *  hardcoded dates, since ConsultationsPage classifies status from Date.now(). */
function makeBookings() {
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  return [
    {
      id: 1, lawyer_id: 1, lawyer_npub: 'npub1sarah00000000000sarah',
      start_time: iso(now - 2 * 60_000), end_time: iso(now + 40 * 60_000),
      status: 'booked', reason: null, attorney_confirmed: true,
    },
    {
      id: 2, lawyer_id: 3, lawyer_npub: 'npub1michelle00000000helle',
      start_time: iso(now + 2 * 86_400_000), end_time: iso(now + 2 * 86_400_000 + 30 * 60_000),
      status: 'booked', reason: null, attorney_confirmed: true,
    },
    {
      id: 3, lawyer_id: 2, lawyer_npub: 'npub1james00000000000james',
      start_time: iso(now - 5 * 86_400_000), end_time: iso(now - 5 * 86_400_000 + 45 * 60_000),
      // Confirmed, so it classifies by clock and reads as completed. An unconfirmed past
      // booking deliberately does not — see the pending_verification case below.
      status: 'booked', reason: null, attorney_confirmed: true,
    },
  ];
}

describe('Consultations (Bookings) page', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    capturedHandlers = null;
    sessionStorage.clear();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      }
      if (url === '/db_api/lawyers') return Promise.resolve({ data: [] });
      if (url === '/db_api/my_client_bookings') return Promise.resolve({ data: makeBookings() });
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });
  });

  it('shows stat tiles reflecting real bookings, classified by real start/end times', async () => {
    renderPage();

    // 1 ready (in progress), 1 upcoming, 1 completed -> Scheduled=2, Ready now=1, Completed=1.
    const scheduledTile = await screen.findByTestId('stat-tile-Scheduled');
    expect(within(scheduledTile).getByText('2')).toBeInTheDocument();

    const readyTile = screen.getByTestId('stat-tile-Ready now');
    expect(within(readyTile).getByText('1')).toBeInTheDocument();

    const completedTile = screen.getByTestId('stat-tile-Completed');
    expect(within(completedTile).getByText('1')).toBeInTheDocument();

    expect(screen.getByTestId('stat-tile-Consult hours')).toBeInTheDocument();
  });

  it('shows the UpNext card for the in-progress consultation, with a placeholder name before enrichment resolves', async () => {
    renderPage();

    const upNext = await screen.findByTestId('upnext-card');
    expect(within(upNext).getByText('Ready to join')).toBeInTheDocument();
    // No Nostr event has arrived yet — shortened npub placeholder, not a fabricated name.
    expect(within(upNext).getByText('npub1sar…sarah')).toBeInTheDocument();
  });

  it('replaces the placeholder with the real display name once Nostr metadata resolves', async () => {
    renderPage();
    const upNext = await screen.findByTestId('upnext-card');

    expect(capturedHandlers).not.toBeNull();
    capturedHandlers!.onevent?.({
      pubkey: 'pk-npub1sarah00000000000sarah',
      content: JSON.stringify({ display_name: 'Sarah Martinez' }),
    });

    // The same ready consultation renders in both the UpNext card and the Scheduled
    // list's ConsultationCard, so scope the query to just one to avoid a real
    // ambiguous-match failure (both correctly update — this isn't testing that).
    await waitFor(() => {
      expect(within(upNext).getByText('Sarah Martinez')).toBeInTheDocument();
    });
  });

  it('lists scheduled and past consultations in their own sections', async () => {
    renderPage();

    const scheduledSection = await screen.findByTestId('scheduled-section');
    expect(within(scheduledSection).getByText('npub1mic…helle')).toBeInTheDocument();

    const pastSection = screen.getByTestId('past-section');
    expect(within(pastSection).getByText('npub1jam…james')).toBeInTheDocument();
  });

  it('hides the Pending verification section when nothing is pending', async () => {
    renderPage();

    await screen.findByTestId('scheduled-section');
    expect(screen.queryByTestId('pending-verification-section')).not.toBeInTheDocument();
  });

  it('shows the Pending verification section when a booking is pending', async () => {
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      }
      if (url === '/db_api/lawyers') return Promise.resolve({ data: [] });
      if (url === '/db_api/my_client_bookings') {
        return Promise.resolve({ data: [{
          id: 9, lawyer_id: 2, lawyer_npub: 'npub1james00000000000james',
          start_time: iso(now - 5 * 86_400_000), end_time: iso(now - 5 * 86_400_000 + 45 * 60_000),
          status: 'booked', reason: null, attorney_confirmed: false,
        }] });
      }
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });
    renderPage();

    expect(await screen.findByTestId('pending-verification-section')).toBeInTheDocument();
  });

  it('keeps a past unconfirmed booking flagged rather than rolling it into Completed', async () => {
    // The lawyer never confirmed and the slot has come and gone. Classifying by the clock
    // alone would call that "completed" and retire it from view, so the client would never
    // learn it was not honoured; it stays pending_verification instead.
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      }
      if (url === '/db_api/lawyers') return Promise.resolve({ data: [] });
      if (url === '/db_api/my_client_bookings') {
        return Promise.resolve({
          data: [{
            id: 9, lawyer_id: 2, lawyer_npub: 'npub1james00000000000james',
            start_time: iso(now - 5 * 86_400_000), end_time: iso(now - 5 * 86_400_000 + 45 * 60_000),
            status: 'booked', reason: null, attorney_confirmed: false,
          }],
        });
      }
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });

    renderPage();

    const completedTile = await screen.findByTestId('stat-tile-Completed');
    expect(within(completedTile).getByText('0')).toBeInTheDocument();
  });

  it('shows an error and no stale data when the bookings fetch fails', async () => {
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      }
      if (url === '/db_api/lawyers') return Promise.resolve({ data: [] });
      if (url === '/db_api/my_client_bookings') return Promise.reject(new Error('network error'));
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });

    renderPage();

    expect(await screen.findByText(/could not load your consultations/i)).toBeInTheDocument();
    expect(screen.queryByTestId('upnext-card')).not.toBeInTheDocument();
  });
});
