import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import ClaimAdminPage from '../../components/Auth/ClaimAdminPage';
import api from '../../components/Utils/apiClient';
import { performNostrLogin, signerFromNsec } from '../../components/Utils/nostrLogin';
import { applyLoginSideEffects } from '../../components/Auth/applyLoginSideEffects';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn((err: unknown) => (err instanceof Error ? err.message : 'An unexpected error occurred.')),
}));

// nostr-tools ships ESM-only, which Jest's transform skips; fixed keys make the page's output checkable.
jest.mock('nostr-tools', () => ({
  generateSecretKey: jest.fn(() => new Uint8Array(32)),
  getPublicKey: jest.fn(() => 'fakepubkeyhex'),
  nip19: {
    nsecEncode: jest.fn(() => 'nsec1generatedkey'),
    npubEncode: jest.fn(() => 'npub1generatedkey'),
  },
}));

jest.mock('../../components/Utils/nostrLogin', () => ({
  signerFromNsec: jest.fn(() => ({ npub: 'npub1generatedkey', pubkeyHex: 'fakepubkeyhex', nsec: 'nsec1generatedkey', signerType: 'nsec' })),
  performNostrLogin: jest.fn(),
}));

jest.mock('../../components/Auth/applyLoginSideEffects', () => ({
  applyLoginSideEffects: jest.fn(() => 'super_admin'),
}));

const CODE = '7KQ9-XM2P-4VRT-LW8N';
const EXISTING = 'npub1existingaccountkey';
const mockedGet = api.get as jest.Mock;
const mockedPost = api.post as jest.Mock;

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/claim-admin" element={<ClaimAdminPage />} />
        <Route path="/host" element={<div>Host Dashboard home</div>} />
        <Route path="/login" element={<div>Sign-in page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedGet.mockResolvedValue({ data: { state: 'open' } });
  mockedPost.mockResolvedValue({ data: { npub: 'npub1generatedkey' } });
  (performNostrLogin as jest.Mock).mockResolvedValue({ role: 'super_admin', npub: 'npub1generatedkey', token: 't' });
});

test('a link without a code says so and asks nothing', () => {
  renderAt('/claim-admin');
  expect(screen.getByText(/no claim code/i)).toBeInTheDocument();
  expect(mockedGet).not.toHaveBeenCalled();
});

test('an expired link shows the server\'s own words', async () => {
  mockedGet.mockRejectedValue(new Error('This claim link has expired. Ask whoever installed MoreInLaw for a new one.'));
  renderAt(`/claim-admin?code=${CODE}`);
  expect(await screen.findByText(/This claim link has expired/)).toBeInTheDocument();
  expect(mockedGet).toHaveBeenCalledWith('/api/admin-claim/status', { params: { code: CODE } });
  expect(screen.queryByRole('button', { name: /create a new key/i })).not.toBeInTheDocument();
});

test('a new key cannot be used until the admin confirms they saved it', async () => {
  const user = userEvent.setup();
  renderAt(`/claim-admin?code=${CODE}`);
  await user.click(await screen.findByRole('button', { name: /create a new key/i }));

  expect(screen.getByText('nsec1generatedkey')).toBeInTheDocument();
  const become = screen.getByRole('button', { name: /become the admin/i });
  expect(become).toBeDisabled();

  await user.click(screen.getByRole('checkbox', { name: /saved my private key/i }));
  expect(become).toBeEnabled();
  await user.click(become);

  expect(mockedPost).toHaveBeenCalledWith('/api/admin-claim/redeem', { code: CODE, npub: 'npub1generatedkey' });
  await waitFor(() => expect(performNostrLogin).toHaveBeenCalledWith({
    signer: expect.objectContaining({ npub: 'npub1generatedkey' }),
    endpoint: '/api/login/verify_unified',
  }));
  expect(signerFromNsec).toHaveBeenCalledWith('nsec1generatedkey');
  expect(applyLoginSideEffects).toHaveBeenCalled();
  expect(await screen.findByText('Host Dashboard home')).toBeInTheDocument();
});

test('an existing account claims with its npub and is sent to sign in', async () => {
  const user = userEvent.setup();
  renderAt(`/claim-admin?code=${CODE}`);
  await user.click(await screen.findByRole('button', { name: /already have a nostr account/i }));
  await user.type(screen.getByLabelText(/your npub/i), EXISTING);
  await user.click(screen.getByRole('button', { name: /become the admin/i }));

  expect(mockedPost).toHaveBeenCalledWith('/api/admin-claim/redeem', { code: CODE, npub: EXISTING });
  expect(performNostrLogin).not.toHaveBeenCalled();
  await user.click(await screen.findByRole('link', { name: /sign in/i }));
  expect(await screen.findByText('Sign-in page')).toBeInTheDocument();
});

test('a refused claim shows why and keeps the key on screen', async () => {
  mockedPost.mockRejectedValue(new Error('This site already has an admin.'));
  const user = userEvent.setup();
  renderAt(`/claim-admin?code=${CODE}`);
  await user.click(await screen.findByRole('button', { name: /create a new key/i }));
  await user.click(screen.getByRole('checkbox', { name: /saved my private key/i }));
  await user.click(screen.getByRole('button', { name: /become the admin/i }));

  expect(await screen.findByText('This site already has an admin.')).toBeInTheDocument();
  expect(screen.getByText('nsec1generatedkey')).toBeInTheDocument();
  expect(performNostrLogin).not.toHaveBeenCalled();
});
