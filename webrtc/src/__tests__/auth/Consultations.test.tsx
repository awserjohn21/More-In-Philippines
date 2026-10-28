import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

jest.mock('nostr-tools', () => ({
  // Constructed at import time by a module the page pulls in; nothing here subscribes.
  SimplePool: jest.fn().mockImplementation(() => ({ subscribeMany: jest.fn(), close: jest.fn() })),
  nip19: {
    // Every mock npub below decodes to a distinct fake pubkey so resolved names can be
    // matched back to the right booking.
    decode: jest.fn((npub: string) => ({ type: 'npub', data: `pk-${npub}` })),
  },
}));

// Held open by default so a test sees the shortened-npub placeholder; a test that wants a
// real name resolves it through `resolveNames`.
let resolveNames: (found: Map<string, { display_name?: string }>) => void = () => {};
jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  DEFAULT_RELAYS: [],
  fetchMetadataMany: jest.fn(() => new Promise((resolve) => { resolveNames = resolve; })),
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

type Booking = ReturnType<typeof makeBookings>[number];
type Page = { items: Booking[]; next_cursor: { before_start: string; before_id: number } | null };

/** Routes the page's requests the way the server splits them: the active list, one page of each
 *  history section (or several, keyed by cursor id), and the totals. */
function serve({
  active,
  completed = { items: [], next_cursor: null },
  cancelled = { items: [], next_cursor: null },
  morePages = {},
  summary = { completed: 0, completed_minutes: 0, cancelled: 0 },
  failActive = false,
}: {
  active: Booking[];
  completed?: Page;
  cancelled?: Page;
  morePages?: Record<number, Page>;
  summary?: { completed: number; completed_minutes: number; cancelled: number };
  failActive?: boolean;
}) {
  mockedApi.get.mockImplementation((url: string, config?: { params?: Record<string, unknown> }) => {
    const params = config?.params ?? {};
    if (url === '/db_api/user') {
      return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
    }
    if (url === '/db_api/lawyers') return Promise.resolve({ data: [] });
    if (url === '/db_api/my_client_bookings/summary') return Promise.resolve({ data: summary });
    if (url === '/db_api/my_client_bookings') {
      if (params.scope === 'active') {
        return failActive ? Promise.reject(new Error('network error')) : Promise.resolve({ data: active });
      }
      if (params.before_id != null) return Promise.resolve({ data: morePages[Number(params.before_id)] });
      if (params.scope === 'completed') return Promise.resolve({ data: completed });
      if (params.scope === 'cancelled') return Promise.resolve({ data: cancelled });
    }
    return Promise.reject(new Error(`unexpected url: ${url} ${JSON.stringify(params)}`));
  });
}

/** The default split of makeBookings(): ready and upcoming are active, the past one is history. */
function serveDefault() {
  const [ready, upcoming, past] = makeBookings();
  serve({
    active: [ready, upcoming],
    completed: { items: [past], next_cursor: null },
    summary: { completed: 1, completed_minutes: 45, cancelled: 0 },
  });
}

describe('Consultations (Bookings) page', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    sessionStorage.clear();
    serveDefault();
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

    resolveNames(new Map([['pk-npub1sarah00000000000sarah', { display_name: 'Sarah Martinez' }]]));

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
    serve({ active: [{
      id: 9, lawyer_id: 2, lawyer_npub: 'npub1james00000000000james',
      start_time: iso(now - 5 * 86_400_000), end_time: iso(now - 5 * 86_400_000 + 45 * 60_000),
      status: 'booked', reason: null, attorney_confirmed: false,
    }] });
    renderPage();

    expect(await screen.findByTestId('pending-verification-section')).toBeInTheDocument();
  });

  it('keeps a past unconfirmed booking flagged rather than rolling it into Completed', async () => {
    // The lawyer never confirmed and the slot has come and gone. Classifying by the clock
    // alone would call that "completed" and retire it from view, so the client would never
    // learn it was not honoured; it stays pending_verification instead.
    // The server's active list carries it (unconfirmed counts as active whatever the time), and
    // the page must file it under Pending verification rather than Past rooms.
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    serve({ active: [{
      id: 9, lawyer_id: 2, lawyer_npub: 'npub1james00000000000james',
      start_time: iso(now - 5 * 86_400_000), end_time: iso(now - 5 * 86_400_000 + 45 * 60_000),
      status: 'booked', reason: null, attorney_confirmed: false,
    }] });

    renderPage();

    const pending = await screen.findByTestId('pending-verification-section');
    expect(within(pending).getByText('npub1jam…james')).toBeInTheDocument();
    expect(within(screen.getByTestId('past-section')).queryByText('npub1jam…james')).not.toBeInTheDocument();
  });

  it('takes the Completed and Consult hours tiles from the server totals, not the loaded page', async () => {
    // Only one past consultation is on screen, but the client has 7 (12 hours) in all.
    const [ready, upcoming, past] = makeBookings();
    serve({
      active: [ready, upcoming],
      completed: { items: [past], next_cursor: { before_start: past.start_time, before_id: past.id } },
      summary: { completed: 7, completed_minutes: 720, cancelled: 0 },
    });

    renderPage();

    const completedTile = await screen.findByTestId('stat-tile-Completed');
    expect(within(completedTile).getByText('7')).toBeInTheDocument();
    expect(within(screen.getByTestId('stat-tile-Consult hours')).getByText('12h')).toBeInTheDocument();
  });

  it('loads older past consultations with Load more, then hides the button at the end', async () => {
    const now = Date.now();
    const iso = (ms: number) => new Date(ms).toISOString();
    const [ready, upcoming, past] = makeBookings();
    const older = {
      id: 4, lawyer_id: 5, lawyer_npub: 'npub1oscar00000000000oscar',
      start_time: iso(now - 40 * 86_400_000), end_time: iso(now - 40 * 86_400_000 + 30 * 60_000),
      status: 'booked', reason: null, attorney_confirmed: true,
    };
    serve({
      active: [ready, upcoming],
      completed: { items: [past], next_cursor: { before_start: past.start_time, before_id: past.id } },
      morePages: { [past.id]: { items: [older], next_cursor: null } },
      summary: { completed: 2, completed_minutes: 75, cancelled: 0 },
    });

    renderPage();

    const pastSection = await screen.findByTestId('past-section');
    await userEvent.click(within(pastSection).getByRole('button', { name: /load more \(1 more\)/i }));

    expect(await within(pastSection).findByText('npub1osc…oscar')).toBeInTheDocument();
    expect(within(pastSection).getByText('npub1jam…james')).toBeInTheDocument();
    expect(mockedApi.get).toHaveBeenCalledWith('/db_api/my_client_bookings', {
      params: { scope: 'completed', limit: 20, before_start: past.start_time, before_id: past.id },
    });
    expect(within(pastSection).queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
  });

  it('shows an error and no stale data when the bookings fetch fails', async () => {
    serve({ active: [], failActive: true });

    renderPage();

    expect(await screen.findByText(/could not load your consultations/i)).toBeInTheDocument();
    expect(screen.queryByTestId('upnext-card')).not.toBeInTheDocument();
  });
});
