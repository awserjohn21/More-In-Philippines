import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import CLogin from '../../components/Client/Auth/CLogin';
import api from '../../components/Utils/apiClient';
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

describe('CLogin', () => {
  beforeEach(() => {
    // Reset redirect assertions between tests.
    mockNavigate.mockReset();
  });

  it('logs in a client with a manual nsec and clears the form on success', async () => {
    // Arrange a successful manual login path.
    mockedNip19.decode.mockReturnValue({ type: 'nsec', data: 'private-key' });
    mockedNip19.npubEncode.mockReturnValue('npub1client');
    mockedGetPublicKey.mockReturnValue('pubkey-hex');
    mockedGetEventHash.mockReturnValue('event-id');
    mockedHexToBytes.mockReturnValue(new Uint8Array([1, 2, 3]));
    mockedBytesToHex.mockReturnValue('signature-hex');
    mockedSchnorrSign.mockResolvedValue(new Uint8Array([4, 5, 6]));
    mockedApi.get.mockResolvedValue({ data: { challenge: 'challenge-token' } });
    mockedApi.post.mockResolvedValue({ data: { message: 'Login successful' } });

    render(
      <MemoryRouter>
        <CLogin />
      </MemoryRouter>
    );

    // CLogin opens on a role picker; pick "Client" to reach the nsec form.
    await userEvent.click(screen.getByRole('button', { name: 'Login as Client' }));

    // Simulate the user entering an nsec and submitting the form.
    await userEvent.type(screen.getByLabelText(/secret key/i), 'nsec123');
    await userEvent.click(screen.getByRole('button', { name: 'Login' }));

    // The login request should be built with the expected auth payload.
    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith(
        '/api/login/verify',
        expect.objectContaining({
          npub: 'npub1client',
          signature: 'signature-hex',
        }),
        { withCredentials: true }
      );
    });

    // Successful login stores account info, redirects, and clears the field.
    expect(localStorage.getItem('accountInfo')).toContain('pubkey-hex');
    expect(mockNavigate).toHaveBeenCalledWith('/home');
    expect(screen.getByLabelText(/secret key/i)).toHaveValue('');
  });

  it('preserves the typed nsec when manual client login is invalid', async () => {
    // Arrange an invalid nsec so the component rejects the login early.
    mockedNip19.decode.mockReturnValue({ type: 'npub', data: 'not-an-nsec' });

    render(
      <MemoryRouter>
        <CLogin />
      </MemoryRouter>
    );

    // CLogin opens on a role picker; pick "Client" to reach the nsec form.
    await userEvent.click(screen.getByRole('button', { name: 'Login as Client' }));

    // Simulate a bad manual login attempt.
    await userEvent.type(screen.getByLabelText(/secret key/i), 'bad-secret');
    await userEvent.click(screen.getByRole('button', { name: 'Login' }));

    // Invalid input should keep the typed value for retry without ever calling the backend.
    expect(mockedApi.post).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/secret key/i)).toHaveValue('bad-secret');
  });
});