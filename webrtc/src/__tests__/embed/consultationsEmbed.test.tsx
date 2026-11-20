import { render, screen, within } from '@testing-library/react';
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
// Held open so cards show the shortened-npub placeholder.

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  DEFAULT_RELAYS: [],
  fetchMetadataMany: jest.fn(() => new Promise(() => {})),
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
      <MemoryRouter initialEntries={['/app/consultations']}>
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

describe('Consultations on the phone (/app)', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    sessionStorage.clear();
    serveDefault();
  });

  it('shows Upcoming cards only, each with a status pill, and the switch swaps to Completed', async () => {
    renderPage();
    const ready = await screen.findByRole('button', { name: /npub1sar…sarah/ });
    expect(within(ready).getByText('Ready to join')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /npub1mic…helle/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /npub1jam…james/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Completed' }));
    const past = await screen.findByRole('button', { name: /npub1jam…james/ });
    expect(within(past).getByText('Completed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /npub1sar…sarah/ })).not.toBeInTheDocument();
  });

  // The long sentence ran past a phone-width card and pushed every pill off screen.
  it('gives a booking whose payment is confirming a short pill, with the full wording when opened', async () => {
    const [, upcoming] = makeBookings();
    serve({ active: [{ ...upcoming, attorney_confirmed: false }] });
    renderPage();

    const card = await screen.findByRole('button', { name: /npub1mic…helle/ });
    expect(within(card).getByText('Payment confirming')).toBeInTheDocument();
    expect(within(card).queryByText('Waiting for your payment to confirm')).not.toBeInTheDocument();
    await userEvent.click(card);
    expect(await screen.findByText('Waiting for your payment to confirm')).toBeInTheDocument();
  });

  it('expands a card in place to show its actions and when it can be joined', async () => {
    renderPage();
    const upcoming = await screen.findByRole('button', { name: /npub1mic…helle/ });
    expect(upcoming).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Reschedule' })).not.toBeInTheDocument();
    await userEvent.click(upcoming);
    expect(upcoming).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByRole('button', { name: 'Reschedule' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('titles the page as the phone app does, with no stat tiles or section headings', async () => {
    renderPage();
    await screen.findByRole('button', { name: /npub1mic…helle/ });
    expect(screen.queryByText('Your Consultations.')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Consultations' })).toBeInTheDocument();
    expect(screen.queryByText('Consult hours')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Scheduled/ })).not.toBeInTheDocument();
  });

  it("describes the client's own payments, not a lawyer's forwarded ones", async () => {
    renderPage();
    expect(await screen.findByText('Payments for your consultations.')).toBeInTheDocument();
    expect(screen.queryByText(/forwarded to your account/)).not.toBeInTheDocument();
  });

  it('says so plainly when there is nothing upcoming', async () => {
    serve({ active: [] });
    renderPage();
    expect(await screen.findByText('No upcoming consultations.')).toBeInTheDocument();
  });

  it('pages upcoming consultations five at a time', async () => {
    const [, upcoming] = makeBookings();
    serve({ active: Array.from({ length: 7 }, (_, n) => ({ ...upcoming, id: 500 + n })) });
    renderPage();
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /npub1mic…helle/ })).toHaveLength(5);
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getAllByRole('button', { name: /npub1mic…helle/ })).toHaveLength(2);
  });

  it('pages completed ones too, fetching the next batch from the server when a page needs it', async () => {
    const [, , past] = makeBookings();
    const batch = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ ...past, id: from + i }));
    serve({
      active: [],
      completed: { items: batch(600, 5), next_cursor: { before_start: past.start_time, before_id: 600 } },
      morePages: { 600: { items: batch(700, 2), next_cursor: null } },
      summary: { completed: 7, completed_minutes: 0, cancelled: 0 },
    });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Completed' }));
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findAllByRole('button', { name: /npub1jam…james/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Load more/i })).not.toBeInTheDocument();
  });

  // Cancelled bookings used to sit under Completed; the website lists them on their own.
  it('lists cancelled consultations under their own Cancelled pill, not under Completed', async () => {
    const [, , past] = makeBookings();
    const dropped = { ...past, id: 9, lawyer_npub: 'npub1dana00000000000000dana', status: 'cancelled' };
    serve({
      active: [],
      completed: { items: [past], next_cursor: null },
      cancelled: { items: [dropped], next_cursor: null },
      summary: { completed: 1, completed_minutes: 45, cancelled: 1 },
    });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Completed' }));
    expect(await screen.findByRole('button', { name: /npub1jam…james/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /npub1dan…/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Cancelled' }));
    expect(await screen.findByRole('button', { name: /npub1dan…/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /npub1jam…james/ })).not.toBeInTheDocument();
  });

  it('says so plainly when nothing was cancelled', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Cancelled' }));
    expect(await screen.findByText('No cancelled consultations.')).toBeInTheDocument();
  });

  it('pages cancelled ones, fetching the next batch from the server when a page needs it', async () => {
    const [, , past] = makeBookings();
    const batch = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({ ...past, id: from + i, status: 'cancelled' }));
    serve({
      active: [],
      cancelled: { items: batch(800, 5), next_cursor: { before_start: past.start_time, before_id: 800 } },
      morePages: { 800: { items: batch(900, 2), next_cursor: null } },
      summary: { completed: 0, completed_minutes: 0, cancelled: 7 },
    });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Cancelled' }));
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findAllByRole('button', { name: /npub1jam…james/ })).toHaveLength(2);
  });
});
