import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import AccountCreation from '../../components/Admin/Auth/signup/accountCreation';
import { useAffidavitState, useIdState } from '../../components/States/AuthStates';
import { publishMetadata } from '../../components/Utils/NostrUtilsMan';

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
// direct import of it needs mocking, same pattern as AdminLogin.test.tsx. Deterministic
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

const mockedAxiosPost = jest.fn();
jest.mock('axios', () => ({
  __esModule: true,
  default: { post: (...args: unknown[]) => mockedAxiosPost(...args) },
}));

/** Selects a country from the MUI Autocomplete by visible label text. */
async function selectCountry(name: string) {
  const combobox = screen.getByRole('combobox', { name: 'Country' });
  await userEvent.click(combobox);
  await userEvent.clear(combobox);
  await userEvent.type(combobox, name);
  const option = await screen.findByRole('option', { name: new RegExp(name) });
  await userEvent.click(option);
}

/** Renders AccountCreation, advances past intro, and fills in the full name field.
 * Name, country, and address all live on this single "details" phase — there's no
 * ID upload here anymore (it's redundant with the affidavit itself, captured later
 * from the Verification tab instead). */
async function renderAtDetails() {
  render(
    <MemoryRouter>
      <AccountCreation />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole('button', { name: "I'm ready — Start" }));
  await screen.findByText('Tell us about yourself');
  await userEvent.type(screen.getByLabelText('Full name'), 'Juan Dela Cruz');
}

/** Fills every required field on the details phase (name, country, address). */
async function fillAllDetails(country: string) {
  await renderAtDetails();
  await selectCountry(country);
  await userEvent.type(screen.getByLabelText('Address'), '123 Main St');
}

describe('AccountCreation — details phase', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: '', submissionId: null, fullName: '', country: '', address: '',
        idCardImage: '', lawyerRegistryWebsite: '', verifiedRegistryUrl: '',
        generatedPdfBlob: null, uploadedAffidavit: '', affidavitKey: '', idCardKey: '',
      },
    });
    useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });
  });

  it('requires name, country, and address before Continue is enabled — no ID upload here', async () => {
    await renderAtDetails();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    await selectCountry('Japan');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    await userEvent.type(screen.getByLabelText('Address'), '123 Main St');
    expect(screen.getByRole('button', { name: 'Continue' })).not.toBeDisabled();

    expect(document.getElementById('lawyer-id-upload')).not.toBeInTheDocument();
  });

  it('advances straight to key generation on Continue — no intermediate phase', async () => {
    await fillAllDetails('Japan');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Generate Your Keys')).toBeInTheDocument();
  });
});

describe('AccountCreation — key generation and terminal screen', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: '', submissionId: null, fullName: '', country: '', address: '',
        idCardImage: '', lawyerRegistryWebsite: '', verifiedRegistryUrl: '',
        generatedPdfBlob: null, uploadedAffidavit: '', affidavitKey: '', idCardKey: '',
      },
    });
    useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });
    mockedAxiosPost.mockReset().mockResolvedValue({ data: {} });
  });

  it('ends on a "Go to Login" terminal screen instead of advancing to a next step', async () => {
    await fillAllDetails('Japan');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Generate Your Keys');

    await userEvent.click(screen.getByRole('button', { name: 'Generate Keys' }));

    const loginLink = await screen.findByRole('link', { name: 'Go to Login' });
    expect(loginLink).toHaveAttribute('href', '/admin');
    // There is no "Continue to Affidavit" (or any other next-step) action anymore.
    expect(screen.queryByText('Continue to Affidavit')).not.toBeInTheDocument();

    // Signup calls /api/signup with the generated npub — no submission_id, no
    // affidavit-related fields, since there's no affidavit step in this flow.
    expect(mockedAxiosPost).toHaveBeenCalledWith(
      'http://localhost:6969/api/signup',
      expect.objectContaining({ npub: 'npub1fake', is_lawyer: true })
    );
  });

  it('clears the affidavit and ID form state once the account is created', async () => {
    await fillAllDetails('Japan');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Generate Your Keys');

    await userEvent.click(screen.getByRole('button', { name: 'Generate Keys' }));
    await screen.findByRole('link', { name: 'Go to Login' });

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

    await fillAllDetails('Japan');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Generate Your Keys');
    await userEvent.click(screen.getByRole('button', { name: 'Generate Keys' }));
    await screen.findByRole('link', { name: 'Go to Login' });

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

    await fillAllDetails('Japan');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Generate Your Keys');
    await userEvent.click(screen.getByRole('button', { name: 'Generate Keys' }));

    // Proves the swallowed geocode rejection never reached the outer catch — the
    // terminal screen still renders instead of falling back to keyPhase "idle".
    const loginLink = await screen.findByRole('link', { name: 'Go to Login' });
    expect(loginLink).toHaveAttribute('href', '/admin');

    // Proves the profile itself still publishes despite the geocode failure.
    expect(publishMetadata).toHaveBeenCalledWith(
      'nsec1fake',
      expect.objectContaining({ geohash: undefined })
    );
  });
});
