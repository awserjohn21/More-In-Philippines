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

// accountCreation.tsx/login.tsx import API_URL directly (not just via apiClient), and
// config/api.ts reads import.meta.env — Vite-only syntax Jest's ts-jest transform can't
// parse — so it needs its own lightweight mock, matching AccountCreation.test.tsx's pattern.
jest.mock('../../config/api', () => ({
  API_URL: 'http://localhost:6969',
}), { virtual: true });

jest.mock('../../components/Utils/apiClient', () => {
  const actual = jest.requireActual('../../components/Utils/apiClient');
  return {
    __esModule: true,
    default: {
      get: jest.fn(),
      post: jest.fn(),
    },
    // Both narrowing helpers come from the real module: login.tsx branches on the error *code*
    // to decide whether to keep the stashed signup key, so a stubbed one would silently take
    // the wrong branch. Only the axios instance is faked here.
    extractApiError: actual.extractApiError,
    extractApiErrorCode: actual.extractApiErrorCode,
  };
});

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
    await userEvent.type(screen.getByLabelText(/secret key/i), 'lawyer-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Login' }));

    // Successful login stores the token, redirects, and clears the field.
    await waitFor(() => {
      expect(useTokenState.getState().accessToken).toBe('access-token');
    });

    expect(mockNavigate).toHaveBeenCalledWith('/admin/dashboard');
    expect(screen.getByLabelText(/secret key/i)).toHaveValue('');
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
      },
    });

    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );

    // Simulate a login attempt when verification is needed.
    await userEvent.type(screen.getByLabelText(/secret key/i), 'lawyer-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Login' }));

    // The component should redirect to the profile's verification tab instead of the dashboard.
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/profile', { state: { openVerificationTab: true } });
    });

    expect(screen.getByLabelText(/secret key/i)).toHaveValue('');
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
    mockedApi.post.mockRejectedValue({
      isAxiosError: true,
      response: { status: 401, data: { error: 'Bad credentials' } },
      config: {},
    });

    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );

    // Simulate a failed login attempt.
    await userEvent.type(screen.getByLabelText(/secret key/i), 'lawyer-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Login' }));

    // Failed login should show feedback inline and keep the typed value for retry.
    expect(await screen.findByRole('alert')).toHaveTextContent('Bad credentials');
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/secret key/i)).toHaveValue('lawyer-secret');
  });

  it('shows an inline alert instead of redirecting when the nsec is an unregistered lawyer', async () => {
    // Arrange a valid signature but a backend rejection: no lawyer record for this npub.
    mockedNip19.decode.mockReturnValue({ type: 'nsec', data: 'private-key' });
    mockedNip19.npubEncode.mockReturnValue('npub1lawyer');
    mockedGetPublicKey.mockReturnValue('pubkey-hex');
    mockedGetEventHash.mockReturnValue('event-id');
    mockedHexToBytes.mockReturnValue(new Uint8Array([1, 2, 3]));
    mockedBytesToHex.mockReturnValue('signature-hex');
    mockedSchnorrSign.mockResolvedValue(new Uint8Array([4, 5, 6]));
    mockedApi.get.mockResolvedValue({ data: { challenge: 'challenge-token' } });
    mockedApi.post.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 403,
        data: {
          error: 'You are not a registered lawyer. Please sign up first.',
          code: 'NOT_REGISTERED_LAWYER',
          details: {},
        },
      },
      config: {},
    });

    render(
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    );

    // Simulate a login attempt with an unregistered lawyer nsec.
    await userEvent.type(screen.getByLabelText(/secret key/i), 'lawyer-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Login' }));

    // Should reject in place with an alert, never redirect to sign-up.
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'You are not a registered lawyer. Please sign up first.'
    );
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});