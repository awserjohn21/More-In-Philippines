import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import CHome from '../../components/Client/Home';
import api from '../../components/Utils/apiClient';
import { useTokenState } from '../../components/States/AuthStates';

// Track redirects and shared store updates without relying on real app state.
const mockNavigate = jest.fn();
const mockSetRelays = jest.fn();
const mockSetServers = jest.fn();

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
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  fetchRelays: jest.fn().mockResolvedValue([]),
  fetchServers: jest.fn().mockResolvedValue([]),
  fetchMetadata: jest.fn().mockResolvedValue({ display_name: 'Alice' }),
  convertToHex: jest.fn().mockReturnValue('pubkey-hex'),
}));

jest.mock('../../components/Utils/RoomUtils', () => ({
  generateRooms: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../components/States/NostrStates', () => ({
  useNostrState: {
    getState: () => ({
      setRelays: mockSetRelays,
      setServers: mockSetServers,
    }),
  },
}));

// Reuse one typed API mock so each test only sets the response it cares about.
const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

describe('Client logout', () => {
  beforeEach(() => {
    // Start each test with clean redirect and shared-store spies.
    mockNavigate.mockReset();
    mockSetRelays.mockReset();
    mockSetServers.mockReset();
    mockedApi.get.mockResolvedValue({ data: { user: { npub: 'npub1client' } } });
  });

  it('cleans up client auth state and routes to /login after logout succeeds', async () => {
    // Seed the same local auth state the page would have after login.
    useTokenState.setState({ accessToken: 'client-token' });
    localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'pubkey-hex' }));
    mockedApi.post.mockResolvedValue({ data: { message: 'Logout successful' } });

    render(
      <MemoryRouter>
        <CHome />
      </MemoryRouter>
    );

    // Click logout the same way a real user would.
    await userEvent.click(await screen.findByRole('button', { name: 'Logout' }));

    // Confirm the component calls the backend logout endpoint.
    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith('/api/logout', {}, { withCredentials: true });
    });

    // After success, local auth state should be cleared and the user sent to login.
    expect(useTokenState.getState().accessToken).toBeNull();
    expect(localStorage.getItem('accountInfo')).toBeNull();
    expect(mockNavigate).toHaveBeenCalledWith('/login');
  });

  it('still clears local client auth state when logout fails', async () => {
    // Seed client auth state, but make the API call fail.
    useTokenState.setState({ accessToken: 'client-token' });
    localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'pubkey-hex' }));
    mockedApi.post.mockRejectedValue(new Error('network failure'));

    render(
      <MemoryRouter>
        <CHome />
      </MemoryRouter>
    );

    // The user can still click logout even if the backend request fails.
    await userEvent.click(await screen.findByRole('button', { name: 'Logout' }));

    // We still expect a redirect so the UI does not leave the user stuck in a bad auth state.
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/login');
    });

    // Local auth data should still be removed on the client side.
    expect(useTokenState.getState().accessToken).toBeNull();
    expect(localStorage.getItem('accountInfo')).toBeNull();
  });
});