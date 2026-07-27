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

// Consultations.tsx imports shared pieces from Home.tsx, which statically
// imports nostr-tools/DEFAULT_RELAYS for its own roster fetch — these need
// mocking even though this page never exercises that code path itself,
// otherwise the module fails to load (same ESM transform issue as HomeRoomsState.test.tsx).
jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({
    subscribeMany: jest.fn().mockReturnValue({ close: jest.fn() }),
    close: jest.fn(),
  })),
  nip19: { decode: jest.fn().mockReturnValue({ type: 'npub', data: 'pubkey' }) },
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

describe('Consultations (Bookings) page', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    sessionStorage.clear();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1client', display_name: 'Alice' } } });
      }
      if (url === '/db_api/lawyers') return Promise.resolve({ data: [] });
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });
  });

  it('shows stat tiles reflecting the seed consultations', async () => {
    renderPage();

    // Seed data: 1 ready, 1 upcoming, 1 completed -> Scheduled=2, Ready now=1, Completed=1.
    const scheduledTile = await screen.findByTestId('stat-tile-Scheduled');
    expect(within(scheduledTile).getByText('2')).toBeInTheDocument();

    const readyTile = screen.getByTestId('stat-tile-Ready now');
    expect(within(readyTile).getByText('1')).toBeInTheDocument();

    const completedTile = screen.getByTestId('stat-tile-Completed');
    expect(within(completedTile).getByText('1')).toBeInTheDocument();

    expect(screen.getByTestId('stat-tile-Consult hours')).toBeInTheDocument();
  });

  it('shows the UpNext card for the ready consultation', async () => {
    renderPage();

    const upNext = await screen.findByTestId('upnext-card');
    expect(within(upNext).getByText('Ready to join')).toBeInTheDocument();
    expect(within(upNext).getByText('Sarah Martinez')).toBeInTheDocument();
  });

  it('lists scheduled and past consultations in their own sections', async () => {
    renderPage();

    const scheduledSection = await screen.findByTestId('scheduled-section');
    expect(within(scheduledSection).getByText('Michelle Williams')).toBeInTheDocument();

    const pastSection = screen.getByTestId('past-section');
    expect(within(pastSection).getByText('James Chen')).toBeInTheDocument();
  });

  it('navigates back to the Dashboard', async () => {
    renderPage();

    await userEvent.click(await screen.findByRole('button', { name: /Back to Dashboard/ }));
    expect(mockNavigate).toHaveBeenCalledWith('/home');
  });
});
