import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material';

import CHome from '../../components/Client/Home';
import AppTopBar from '../../components/Client/AppTopBar';
import api from '../../components/Utils/apiClient';
import { useTokenState } from '../../components/States/AuthStates';
import { lightTheme } from '../../theme';
jest.mock('../../components/Chat/chatLogoutGuard', () => ({ confirmLogoutClearsChat: jest.fn() }));
import { confirmLogoutClearsChat } from '../../components/Chat/chatLogoutGuard';

// LawyerCard reads theme.palette.practiceAreas (a custom extension added by
// theme.ts's buildTheme, not part of MUI's default theme) — render under the
// real app theme so that extension is present, matching how App/ProtectedRoute
// wrap the app in production.
//
// AppTopBar now lives in a persistent layout route (ClientLayout, Routes.tsx)
// rather than being self-rendered by CHome (which is what owns Logout) —
// render them together to match.
const renderHome = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <AppTopBar activeTab="home" />
        <CHome />
      </MemoryRouter>
    </ThemeProvider>
  );

// Track redirects without relying on real app state.
const mockNavigate = jest.fn();

// Mock routing, API calls, and Nostr helpers so this file stays focused on logout behavior.
jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
  },
  extractApiErrorCode: jest.fn(() => undefined),
}));

// Home.tsx imports DEFAULT_RELAYS from this module for lawyer-profile enrichment;
// AppTopBar's display-name fetch also calls convertToHex/fetchMetadata.
jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  DEFAULT_RELAYS: [],
  fetchMetadata: jest.fn().mockResolvedValue(null),
  convertToHex: jest.fn().mockReturnValue('pubkey-hex'),
}));

// config/api.ts reads import.meta.env (Vite-only syntax) at module scope, which
// ts-jest can't transform. Home.tsx now transitively imports it via BookingModal
// (for PAYWALL_SERVER_URL) — mock it so the real file (and its import.meta) never loads.
// STUN_ICE_SERVERS/PEER_CONFIG are here because AppTopBar transitively imports
// Utils/iceServers.ts, which spreads STUN_ICE_SERVERS at module scope — an empty
// list is fine since this test never opens a peer connection.
jest.mock('../../config/api', () => ({
  PAYWALL_SERVER_URL: 'http://localhost:8084',
  STUN_ICE_SERVERS: [],
  PEER_CONFIG: { config: { iceCandidatePoolSize: 0 } },
}));

// AppCalendar pulls in @event-calendar/core, a Svelte-based ESM package Jest can't
// parse (same pre-existing issue AppCalendar.test.tsx works around). This test
// doesn't exercise BookingModal's calendar, so a lightweight stub is enough.
jest.mock('../../components/Calendar/AppCalendar', () => ({
  __esModule: true,
  default: () => null,
}));

// JoinSessionPreview transitively imports DeviceSettingsDialog, which pulls in
// @sapphi-red/web-noise-suppressor (references AudioWorkletNode, unavailable in
// jsdom). Logout behavior doesn't exercise the join-preview dialog.
jest.mock('../../components/Video/JoinSessionPreview', () => ({
  __esModule: true,
  default: () => null,
}));

// SimplePool/nip19 aren't exercised meaningfully here — logout behavior doesn't
// depend on lawyer-roster enrichment, so return an immediately-closable subscription.
jest.mock('nostr-tools', () => ({
  SimplePool: jest.fn().mockImplementation(() => ({
    subscribeMany: jest.fn().mockReturnValue({ close: jest.fn() }),
    close: jest.fn(),
  })),
  nip19: {
    decode: jest.fn().mockReturnValue({ type: 'npub', data: 'pubkey' }),
  },
}));

// Reuse one typed API mock so each test only sets the response it cares about.
const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

describe('Client logout', () => {
  beforeEach(() => {
    // Start each test with a clean redirect spy.
    mockNavigate.mockReset();
    (confirmLogoutClearsChat as jest.Mock).mockResolvedValue(true);
    // Home.tsx caches the roster in sessionStorage across mounts — clear it so
    // tests don't leak cached data between each other.
    sessionStorage.clear();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/user') return Promise.resolve({ data: { user: { npub: 'npub1client' } } });
      if (url === '/db_api/lawyers') return Promise.resolve({ data: [] });
      return Promise.reject(new Error(`unexpected url: ${url}`));
    });
  });

  it('cleans up client auth state and routes to /login after logout succeeds', async () => {
    // Seed the same local auth state the page would have after login.
    useTokenState.setState({ accessToken: 'client-token' });
    localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'pubkey-hex' }));
    mockedApi.post.mockResolvedValue({ data: { message: 'Logout successful' } });

    renderHome();

    // Click logout the same way a real user would — Logout lives in the
    // avatar menu (matching the Lawyer View top bar's pattern), so open it
    // first rather than expecting a bare visible Logout button.
    await userEvent.click(await screen.findByRole('button', { name: /Hi, /i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Logout' }));

    // Confirm the component calls the backend logout endpoint.
    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith('/api/logout', {}, { withCredentials: true });
    });

    // After success, local auth state should be cleared and the user sent to login.
    expect(useTokenState.getState().accessToken).toBeNull();
    expect(localStorage.getItem('accountInfo')).toBeNull();
    expect(mockNavigate).toHaveBeenCalledWith('/login');
  });

  it('cancelling the chat-history warning keeps the client signed in', async () => {
    useTokenState.setState({ accessToken: 'client-token' });
    localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'pubkey-hex' }));
    (confirmLogoutClearsChat as jest.Mock).mockResolvedValue(false);

    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: /Hi, /i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Logout' }));

    await waitFor(() => expect(confirmLogoutClearsChat).toHaveBeenCalled());
    expect(mockedApi.post).not.toHaveBeenCalledWith('/api/logout', {}, { withCredentials: true });
    expect(useTokenState.getState().accessToken).toBe('client-token');
    expect(localStorage.getItem('accountInfo')).not.toBeNull();
    expect(mockNavigate).not.toHaveBeenCalledWith('/login');
  });

  it('still clears local client auth state when logout fails', async () => {
    // Seed client auth state, but make the API call fail.
    useTokenState.setState({ accessToken: 'client-token' });
    localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'pubkey-hex' }));
    mockedApi.post.mockRejectedValue(new Error('network failure'));

    renderHome();

    // The user can still click logout even if the backend request fails.
    // Logout now lives in the avatar menu (matching the Lawyer View top
    // bar's pattern) rather than a bare visible button — open it first.
    await userEvent.click(await screen.findByRole('button', { name: /Hi, /i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Logout' }));

    // We still expect a redirect so the UI does not leave the user stuck in a bad auth state.
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/login');
    });

    // Local auth data should still be removed on the client side.
    expect(useTokenState.getState().accessToken).toBeNull();
    expect(localStorage.getItem('accountInfo')).toBeNull();
  });
});