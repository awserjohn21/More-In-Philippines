import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import AccountCreation from '../../components/Admin/Auth/signup/accountCreation';
import { useAffidavitState, useIdState, usePendingKeyState } from '../../components/States/AuthStates';
import { publishMetadata } from '../../components/Utils/NostrUtilsMan';
import { publishMetadataExtension } from '../../components/Utils/NostrUtilsExt';
import { downloadBlob } from '../../components/Utils/downloadFile';
import { generateSecretKey } from 'nostr-tools';

// Every test here drives the full details phase through userEvent (typing plus an
// MUI Autocomplete selection), which runs comfortably under a second in isolation
// but crosses jest's 5s default when the suite runs in parallel with the rest.
// Same genuine-timeout-not-flake situation already diagnosed for lawyers.near-you;
// raising it here rather than globally keeps a real hang elsewhere still visible.
jest.setTimeout(20000);

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: {
    post: jest.fn(),
  },
  extractApiError: jest.fn((err: unknown) => (err instanceof Error ? err.message : 'An unexpected error occurred.')),
}));

// accountCreation.tsx imports API_URL directly (not just via apiClient), and
// config/api.ts reads import.meta.env — Vite-only syntax Jest's ts-jest transform
// can't parse — so it needs its own lightweight mock, same reasoning as apiClient above.
jest.mock('../../config/api', () => ({
  API_URL: 'http://localhost:6969',
}), { virtual: true });

// nostr-tools ships ESM-only; Jest's default transform ignores node_modules, so any
// direct import of it needs mocking. Deterministic
// return values so the key-generation/terminal-screen tests below can assert on them.
jest.mock('nostr-tools', () => ({
  generateSecretKey: jest.fn(() => new Uint8Array(32)),
  getPublicKey: jest.fn(() => 'fakepubkeyhex'),
  nip19: {
    nsecEncode: jest.fn(() => 'nsec1fake'),
    npubEncode: jest.fn(() => 'npub1fake'),
  },
}));

// Avoids pulling in NostrUtilsMan's own relay/pool dependencies, for the same reason.
jest.mock('../../components/Utils/NostrUtilsMan', () => ({
  publishBadge: jest.fn(),
  publishMetadata: jest.fn(),
}));

// accountCreation.tsx now also reaches NostrUtilsExt.ts for the pending-key (nip-07) signup
// path; that module does `new SimplePool()` at import time, which the mocked `nostr-tools`
// above doesn't export — mock it directly rather than widening the nostr-tools mock.
jest.mock('../../components/Utils/NostrUtilsExt', () => ({
  publishMetadataExtension: jest.fn(),
}));

jest.mock('../../components/Utils/downloadFile', () => ({
  downloadBlob: jest.fn(),
}));

// The real signer needs nostr-tools and a challenge from the server; what matters here is that
// the signup post carries whatever proof it returns, and that a failure to sign stops the signup.
const FAKE_PROOF = { npub: 'npub1fake', signature: 'sig', event: { content: 'challenge' } };
const mockSignChallenge = jest.fn();
const mockSignerForKey = jest.fn();
jest.mock('../../components/Utils/nostrLogin', () => ({
  signChallenge: (...args: unknown[]) => mockSignChallenge(...args),
  signerForKey: (...args: unknown[]) => mockSignerForKey(...args),
}));

const mockedAxiosPost = jest.fn();
jest.mock('axios', () => ({
  __esModule: true,
  default: { post: (...args: unknown[]) => mockedAxiosPost(...args) },
}));

const SIGNUP_URL = 'http://localhost:6969/api/signup';

function LoginPage() {
  const { search } = useLocation();
  return <p>Login page{search}</p>;
}

function renderSignup(path = '/admin/signup') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/signup" element={<AccountCreation />} />
        <Route path="/signup" element={<p>Signup page</p>} />
        <Route path="/login" element={<LoginPage />} />
      </Routes>
    </MemoryRouter>
  );
}

/** Selects a country from the MUI Autocomplete by visible label text. */
async function selectCountry(name: string) {
  const combobox = screen.getByRole('combobox', { name: 'Country of practice' });
  await userEvent.click(combobox);
  await userEvent.clear(combobox);
  await userEvent.type(combobox, name);
  const option = await screen.findByRole('option', { name: new RegExp(name) });
  await userEvent.click(option);
}

/** Fills every required field (name, country, address) and creates the account. */
async function createAccount(path?: string) {
  renderSignup(path);
  await userEvent.type(screen.getByLabelText('Full legal name'), 'Juan Dela Cruz');
  await selectCountry('Japan');
  await userEvent.type(screen.getByLabelText('Office address'), '123 Main St');
  await userEvent.click(screen.getByRole('button', { name: /create my account/i }));
}

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(blob);
  });
}

beforeEach(() => {
  useAffidavitState.setState({
    formData: {
      npub: '', submissionId: null, fullName: '', country: '', address: '',
      idCardImage: '', lawyerRegistryWebsite: '', verifiedRegistryUrl: '',
      generatedPdfBlob: null, uploadedAffidavit: '', affidavitKey: '', idCardKey: '',
    },
  });
  useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });
  usePendingKeyState.getState().clearPendingKey();
  mockedAxiosPost.mockReset().mockResolvedValue({ data: {} });
  mockSignerForKey.mockReset().mockResolvedValue({ npub: 'npub1fake' });
  mockSignChallenge.mockReset().mockResolvedValue(FAKE_PROOF);
});

describe('AccountCreation — details', () => {
  it('opens straight on a short details form, with no intro or key-generation screen', () => {
    renderSignup();

    expect(screen.getByText('Create your lawyer account')).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 2')).toBeInTheDocument();
    // Kept short enough to fit a laptop screen without scrolling; what comes next is on step 2.
    expect(screen.queryByText('What happens next')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "I'm ready — Start" })).not.toBeInTheDocument();
    expect(screen.queryByText('Generate Your Keys')).not.toBeInTheDocument();
    expect(document.getElementById('lawyer-id-upload')).not.toBeInTheDocument();
  });

  it('says which fields are missing instead of sending anything', async () => {
    renderSignup();

    await userEvent.click(screen.getByRole('button', { name: /create my account/i }));

    expect(screen.getByText('Enter your full legal name.')).toBeInTheDocument();
    expect(screen.getByText('Choose your country of practice.')).toBeInTheDocument();
    expect(screen.getByText('Enter your office address.')).toBeInTheDocument();
    expect(mockedAxiosPost).not.toHaveBeenCalled();
  });

  it('goes back to the role chooser', async () => {
    renderSignup();

    await userEvent.click(screen.getByRole('button', { name: /^back$/i }));

    expect(await screen.findByText('Signup page')).toBeInTheDocument();
  });
});

describe('AccountCreation — creating the account', () => {
  it('creates the lawyer account in one step', async () => {
    await createAccount();

    expect(await screen.findByText('Your account is ready.')).toBeInTheDocument();
    expect(mockedAxiosPost).toHaveBeenCalledWith(
      SIGNUP_URL,
      expect.objectContaining({ npub: 'npub1fake', is_lawyer: true })
    );
  });

  it('proves the new key with a signed challenge, so the server accepts the account', async () => {
    await createAccount();

    expect(await screen.findByText('Your account is ready.')).toBeInTheDocument();
    expect(mockSignerForKey).toHaveBeenCalledWith('nsec1fake');
    expect(mockedAxiosPost).toHaveBeenCalledWith(SIGNUP_URL, expect.objectContaining({ login: FAKE_PROOF }));
  });

  it('signs through the extension for an extension key, which has no secret key', async () => {
    usePendingKeyState.getState().setPendingKey({ npub: 'npub1ext', signerType: 'nip-07' });

    await createAccount();

    expect(await screen.findByText('Your account is ready.')).toBeInTheDocument();
    expect(mockSignerForKey).toHaveBeenCalledWith('');
  });

  it('creates nothing when the challenge cannot be signed, and signs again on retry', async () => {
    mockSignChallenge.mockRejectedValueOnce(new Error('Signing was cancelled'));

    await createAccount();

    expect(await screen.findByText(/couldn't save your account/i)).toBeInTheDocument();
    expect(mockedAxiosPost.mock.calls.filter(([url]) => url === SIGNUP_URL)).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(await screen.findByText('Your account is ready.')).toBeInTheDocument();
    expect(mockSignChallenge).toHaveBeenCalledTimes(2);
    expect(mockedAxiosPost.mock.calls.filter(([url]) => url === SIGNUP_URL)).toHaveLength(1);
  });

  it('unlocks Continue only after the save box is ticked, then goes to log in', async () => {
    await createAccount();
    await screen.findByText('Your account is ready.');

    const continueButton = screen.getByRole('button', { name: /continue to log in/i });
    expect(continueButton).toBeDisabled();

    await userEvent.click(screen.getByRole('checkbox', { name: /saved my secret key/i }));
    expect(continueButton).toBeEnabled();

    await userEvent.click(continueButton);
    expect(await screen.findByText('Login page')).toBeInTheDocument();
  });

  it('keeps the redirect on the way to log in', async () => {
    await createAccount('/admin/signup?redirect=%2Fsession%2Froom1');
    await screen.findByText('Your account is ready.');

    await userEvent.click(screen.getByRole('checkbox', { name: /saved my secret key/i }));
    await userEvent.click(screen.getByRole('button', { name: /continue to log in/i }));

    expect(await screen.findByText('Login page?redirect=%2Fsession%2Froom1')).toBeInTheDocument();
  });

  it('offers no Back once the account exists, and says what comes next', async () => {
    await createAccount();
    await screen.findByText('Your account is ready.');

    expect(screen.queryByRole('button', { name: /^back$/i })).not.toBeInTheDocument();
    expect(screen.getByText(/next: verify your identity/i)).toBeInTheDocument();
  });

  it('clears the affidavit and ID form state once the account is created', async () => {
    useIdState.setState({ formData: { id: 'some-id', liveCheckPhoto: '' } });
    await createAccount();
    await screen.findByText('Your account is ready.');

    expect(useAffidavitState.getState().formData.fullName).toBe('');
    expect(useIdState.getState().formData.id).toBe('');
  });

  it('passes geohash/label through to publishMetadata when geocoding succeeds', async () => {
    mockedAxiosPost.mockImplementation((url: string) => {
      if (url === 'http://localhost:6969/api/geocode') {
        return Promise.resolve({ data: { geohash: 'abc123', label: { country: 'Japan' } } });
      }
      return Promise.resolve({ data: {} });
    });

    await createAccount();
    await screen.findByText('Your account is ready.');

    expect(publishMetadata).toHaveBeenCalledWith(
      'nsec1fake',
      expect.objectContaining({ geohash: 'abc123', label: { country: 'Japan' } })
    );
  });

  it('still completes signup and publishes metadata when geocoding fails', async () => {
    mockedAxiosPost.mockImplementation((url: string) => {
      if (url === 'http://localhost:6969/api/geocode') {
        return Promise.reject(new Error('geocode failed'));
      }
      return Promise.resolve({ data: {} });
    });

    await createAccount();

    // Proves the swallowed geocode rejection never reached the outer catch.
    expect(await screen.findByText('Your account is ready.')).toBeInTheDocument();
    expect(publishMetadata).toHaveBeenCalledWith(
      'nsec1fake',
      expect.objectContaining({ geohash: undefined })
    );
  });

  it('shows the real steps while the account is being created', async () => {
    mockedAxiosPost.mockImplementation((url: string) =>
      url === SIGNUP_URL ? new Promise(() => {}) : Promise.resolve({ data: {} })
    );

    await createAccount();

    expect(await screen.findByText(/saving your account/i)).toBeInTheDocument();
    expect(screen.getByText('Secret key made')).toBeInTheDocument();
    expect(screen.getByText('Publishing your profile')).toBeInTheDocument();
  });

  it('marks the step that failed when the server save fails, and retries with the same key', async () => {
    let signupAttempts = 0;
    mockedAxiosPost.mockImplementation((url: string) => {
      if (url === SIGNUP_URL && signupAttempts++ === 0) {
        return Promise.reject(new Error('Network Error'));
      }
      return Promise.resolve({ data: {} });
    });

    await createAccount();

    expect(await screen.findByText(/couldn't save your account/i)).toBeInTheDocument();
    // Nothing was created, so there is no key worth saving and nothing to continue to yet.
    expect(screen.queryByLabelText(/keep private/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /continue to log in/i })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(await screen.findByText('Your account is ready.')).toBeInTheDocument();
    expect(generateSecretKey).toHaveBeenCalledTimes(1);
    const signupBodies = mockedAxiosPost.mock.calls.filter(([url]) => url === SIGNUP_URL).map(([, body]) => body);
    expect(signupBodies).toHaveLength(2);
    for (const body of signupBodies) {
      expect(body).toEqual(expect.objectContaining({ npub: 'npub1fake', is_lawyer: true }));
    }
  });

  it('still finishes when only the profile publish fails, and says so on the screen', async () => {
    (publishMetadata as jest.Mock).mockRejectedValueOnce(new Error('relays down'));

    await createAccount();

    expect(await screen.findByText('Your account is ready.')).toBeInTheDocument();
    expect(screen.getByText(/couldn't be published yet/i)).toBeInTheDocument();
  });

  it('downloads the secret key as a text file', async () => {
    await createAccount();
    await screen.findByText('Your account is ready.');

    await userEvent.click(screen.getByRole('button', { name: /download/i }));

    const mockDownloadBlob = downloadBlob as jest.Mock;
    expect(mockDownloadBlob).toHaveBeenCalledTimes(1);
    const [blob, filename] = mockDownloadBlob.mock.calls[0];
    expect(filename).toBe('moreinlaw-secret-key.txt');
    expect(await readBlob(blob)).toContain('nsec1fake');
  });

  it('lets an extension key continue straight away, with nothing to save', async () => {
    usePendingKeyState.getState().setPendingKey({ npub: 'npub1ext', signerType: 'nip-07' });

    await createAccount();

    expect(await screen.findByText('Your account is ready.')).toBeInTheDocument();
    expect(publishMetadataExtension).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /continue to log in/i })).toBeEnabled();
  });
});
