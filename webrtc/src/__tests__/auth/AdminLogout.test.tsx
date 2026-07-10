import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import AdminMain from '../../components/Admin/AdminMain';
import api from '../../components/Utils/apiClient';
import { useLoginState, useTokenState } from '../../components/States/AuthStates';

// Track redirects without using a real browser history.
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
}));

jest.mock('../../components/Utils/NostrUtilsGlobal', () => ({
  fetchMetadata: jest.fn().mockResolvedValue({ display_name: 'Lawyer Alice' }),
  convertToHex: jest.fn().mockReturnValue('pubkey-hex'),
}));

// AdminMain reads CHAT_TRANSPORT for the MLS unread-badge poll (AD-65 M7);
// config/api.ts uses Vite's `import.meta.env`, which ts-jest's CJS transform
// can't parse, so it must be mocked rather than imported for real.
jest.mock('../../config/api', () => ({
  CHAT_TRANSPORT: 'websocket',
}));

// Reuse one typed API mock so each test only sets the response it cares about.
const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

describe('Admin logout', () => {
  beforeEach(() => {
    // Start each test with clean redirect and shared API setup.
    mockNavigate.mockReset();
    mockedApi.get.mockImplementation((url: string) => {
      if (url === '/db_api/approvals') {
        return Promise.resolve({ data: [] });
      }
      if (url === '/db_api/user') {
        return Promise.resolve({ data: { user: { npub: 'npub1lawyer' } } });
      }
      if (url === '/db_api/user_room') {
        return Promise.resolve({ data: { room_id: 1, room_name: 'npub1lawyer', active: true, user_count: 1 } });
      }
      if (url === '/db_api/data') {
        return Promise.resolve({ data: [] });
      }
      return Promise.resolve({ data: {} });
    });
  });

  it('cleans up admin auth and form state after logout succeeds', async () => {
    // Seed the same admin auth state the dashboard would have after login.
    useLoginState.setState({ formData: { email: '', password: '', nsec: 'lawyer-secret' } });
    useTokenState.setState({ accessToken: 'admin-token' });
    localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'pubkey-hex' }));
    mockedApi.post.mockResolvedValue({ data: { message: 'Logout successful' } });

    render(
      <MemoryRouter>
        <AdminMain />
      </MemoryRouter>
    );

    // Simulate the user clicking logout.
    await userEvent.click(await screen.findByRole('button', { name: 'Logout' }));

    // Confirm the component calls the backend logout endpoint, then clears local state.
    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith('/api/logout', {}, { withCredentials: true });
    });

    expect(useLoginState.getState().formData.nsec).toBe('');
    expect(useTokenState.getState().accessToken).toBeNull();
    expect(localStorage.getItem('accountInfo')).toBeNull();
    expect(mockNavigate).toHaveBeenCalledWith('/admin');
  });

  it('still clears local admin state when logout fails', async () => {
    // Seed admin auth state, but make the backend logout request fail.
    useLoginState.setState({ formData: { email: '', password: '', nsec: 'lawyer-secret' } });
    useTokenState.setState({ accessToken: 'admin-token' });
    localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'pubkey-hex' }));
    mockedApi.post.mockRejectedValue(new Error('network failure'));

    render(
      <MemoryRouter>
        <AdminMain />
      </MemoryRouter>
    );

    // The user can still click logout even if the backend request fails.
    await userEvent.click(await screen.findByRole('button', { name: 'Logout' }));

    // We still expect a redirect and local state cleared so the UI does not keep stale auth data.
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/admin');
    });

    expect(useLoginState.getState().formData.nsec).toBe('');
    expect(useTokenState.getState().accessToken).toBeNull();
    expect(localStorage.getItem('accountInfo')).toBeNull();
  });
});