import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import Login from '../../components/Admin/Auth/login';
import api from '../../components/Utils/apiClient';
import { useTokenState } from '../../components/States/AuthStates';
import { nip19, getPublicKey, getEventHash } from 'nostr-tools';
import { hexToBytes } from 'nostr-tools/utils';
import { bytesToHex } from '@noble/hashes/utils';
import { schnorr } from '@noble/curves/secp256k1';

// Track redirects without using a real browser history.
const mockNavigate = jest.fn();

// Mock routing, API calls, and Nostr helpers so this file only tests login flow behavior.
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

jest.mock('nostr-tools', () => ({
  nip19: {
    decode: jest.fn(),
    npubEncode: jest.fn(),
  },
  getPublicKey: jest.fn(),
  getEventHash: jest.fn(),
}));

jest.mock('nostr-tools/utils', () => ({
  hexToBytes: jest.fn(),
}));

jest.mock('@noble/hashes/utils', () => ({
  bytesToHex: jest.fn(),
}));

jest.mock('@noble/curves/secp256k1', () => ({
  schnorr: {
    sign: jest.fn(),
  },
}));

// Reuse typed mocks so each test can set up only the pieces it needs.
const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };
const mockedNip19 = nip19 as unknown as { decode: jest.Mock; npubEncode: jest.Mock };
const mockedGetPublicKey = getPublicKey as jest.Mock;
const mockedGetEventHash = getEventHash as jest.Mock;
const mockedHexToBytes = hexToBytes as jest.Mock;
const mockedBytesToHex = bytesToHex as jest.Mock;
const mockedSchnorrSign = schnorr.sign as jest.Mock;

describe('Admin login', () => {
  beforeEach(() => {
    // Reset redirect assertions between tests.
    mockNavigate.mockReset();
  });

  it('logs in a lawyer and routes to the admin dashboard on success', async () => {
    // Arrange a successful admin login path.
    mockedNip19.decode.mockReturnValue({ type: 'nsec', data: 'private-key' });
    mockedNip19.npubEncode.mockReturnValue('npub1lawyer');
    mockedGetPublicKey.mockReturnValue('pubkey-hex');
    mockedGetEventHash.mockReturnValue('event-id');
    mockedHexToBytes.mockReturnValue(new Uint8Array([1, 2, 3]));
    mockedBytesToHex.mockReturnValue('signature-hex');
    mockedSchnorrSign.mockResolvedValue(new Uint8Array([4, 5, 6]));
    mockedApi.get.mockResolvedValue({ data: { challenge: 'challenge-token' } });
    mockedApi.post.mockResolvedValue({
      data: { token: 'access-token', status: 'ok', message: 'Login successful' },
    });

    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );

    // Simulate the user entering an nsec and submitting the form.
    await userEvent.type(screen.getByRole('textbox'), 'lawyer-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Login' }));

    // Successful login stores the token, redirects, and clears the field.
    await waitFor(() => {
      expect(useTokenState.getState().accessToken).toBe('access-token');
    });

    expect(mockNavigate).toHaveBeenCalledWith('/admin/dashboard');
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('routes a lawyer to verification when the backend requires it', async () => {
    // Arrange a login response that requires verification.
    mockedNip19.decode.mockReturnValue({ type: 'nsec', data: 'private-key' });
    mockedNip19.npubEncode.mockReturnValue('npub1lawyer');
    mockedGetPublicKey.mockReturnValue('pubkey-hex');
    mockedGetEventHash.mockReturnValue('event-id');
    mockedHexToBytes.mockReturnValue(new Uint8Array([1, 2, 3]));
    mockedBytesToHex.mockReturnValue('signature-hex');
    mockedSchnorrSign.mockResolvedValue(new Uint8Array([4, 5, 6]));
    mockedApi.get.mockResolvedValue({ data: { challenge: 'challenge-token' } });
    mockedApi.post.mockResolvedValue({
      data: {
        token: 'access-token',
        status: 'needs_verification',
        message: 'Verification required',
        redirect_to: '/admin/verification',
      },
    });

    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );

    // Simulate a login attempt when verification is needed.
    await userEvent.type(screen.getByRole('textbox'), 'lawyer-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Login' }));

    // The component should redirect to verification instead of dashboard.
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/admin/verification');
    });

    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('preserves the typed secret key when admin login fails', async () => {
    // Arrange a failed login response.
    mockedNip19.decode.mockReturnValue({ type: 'nsec', data: 'private-key' });
    mockedNip19.npubEncode.mockReturnValue('npub1lawyer');
    mockedGetPublicKey.mockReturnValue('pubkey-hex');
    mockedGetEventHash.mockReturnValue('event-id');
    mockedHexToBytes.mockReturnValue(new Uint8Array([1, 2, 3]));
    mockedBytesToHex.mockReturnValue('signature-hex');
    mockedSchnorrSign.mockResolvedValue(new Uint8Array([4, 5, 6]));
    mockedApi.get.mockResolvedValue({ data: { challenge: 'challenge-token' } });
    mockedApi.post.mockRejectedValue({ response: { data: 'Bad credentials' } });

    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );

    // Simulate a failed login attempt.
    await userEvent.type(screen.getByRole('textbox'), 'lawyer-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Login' }));

    // Failed login should show feedback and keep the typed value for retry.
    await waitFor(() => {
      expect(window.alert).toHaveBeenCalledWith('Login failed: Bad credentials');
    });

    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveValue('lawyer-secret');
  });
});