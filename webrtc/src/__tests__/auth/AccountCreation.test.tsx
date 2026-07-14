import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

import AccountCreation from '../../components/Admin/Auth/signup/accountCreation';
import { useAffidavitState, useIdState } from '../../components/States/AuthStates';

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

/** Selects a fake file into the lawyer-ID upload input, exercising the same FileReader path a real upload would. */
async function uploadFakeIdPhoto() {
  const file = new File(['id-card-bytes'], 'id.jpg', { type: 'image/jpeg' });
  const input = document.getElementById('lawyer-id-upload') as HTMLInputElement;
  await userEvent.upload(input, file);
  await waitFor(() => expect(input.files?.[0]).toBe(file));
  await screen.findByText('Click to replace');
}

/** Renders AccountCreation, advances past intro, and fills in the required name fields. */
async function renderAtDetails() {
  render(
    <MemoryRouter>
      <AccountCreation />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole('button', { name: "I'm ready — Start" }));
  await screen.findByText('Tell us about yourself');
  await userEvent.type(screen.getByLabelText('First name'), 'Juan');
  await userEvent.type(screen.getByLabelText('Last name'), 'Dela Cruz');
}

/** Fills in details, selects a country, advances to the lawyer-ID phase, and uploads a photo. */
async function reachLawyerIdWithPhoto(country: string) {
  await renderAtDetails();
  await selectCountry(country);
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByText('Upload your lawyer ID');
  await uploadFakeIdPhoto();
}

describe('AccountCreation — lawyer ID upload phase', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: '', submissionId: null, firstName: '', middleInitial: '', lastName: '',
        country: '', address: '', idCardImage: '', lawyerRegistryWebsite: '',
        generatedPdfBlob: null, uploadedAffidavit: '',
      },
    });
    useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });
  });

  it('requires an ID photo before Continue is enabled', async () => {
    await renderAtDetails();
    await selectCountry('Japan');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Upload your lawyer ID');

    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    await uploadFakeIdPhoto();

    expect(screen.getByRole('button', { name: 'Continue' })).not.toBeDisabled();
  });

  it('writes the uploaded photo into both the affidavit form data and the face-match reference photo', async () => {
    await reachLawyerIdWithPhoto('Japan');

    expect(useAffidavitState.getState().formData.idCardImage).toContain('data:image/jpeg;base64,');
    expect(useIdState.getState().formData.id).toContain('data:image/jpeg;base64,');
  });

  it('Previous returns to the details form', async () => {
    await renderAtDetails();
    await selectCountry('Japan');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Upload your lawyer ID');

    await userEvent.click(screen.getByRole('button', { name: 'Previous' }));

    expect(await screen.findByText('Tell us about yourself')).toBeInTheDocument();
  });
});

describe('AccountCreation — IBP QR-scan branch', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: '', submissionId: null, firstName: '', middleInitial: '', lastName: '',
        country: '', address: '', idCardImage: '', lawyerRegistryWebsite: '',
        generatedPdfBlob: null, uploadedAffidavit: '',
      },
    });
    useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });
  });

  it('shows the IBP QR-scan step after finishing the lawyer ID upload, for Philippines', async () => {
    await reachLawyerIdWithPhoto('Philippines');

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('Scan Your IBP QR Code')).toBeInTheDocument();
    expect(screen.queryByText('Upload your lawyer ID')).not.toBeInTheDocument();
  });

  it('does not trigger the IBP step for a non-Philippine country, going straight to key generation', async () => {
    await reachLawyerIdWithPhoto('Japan');

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
    expect(await screen.findByText('Generate Your Keys')).toBeInTheDocument();
  });

  it('does not trigger the IBP step while still on earlier phases, only after the lawyer-ID Continue is clicked', async () => {
    await renderAtDetails();
    await selectCountry('Philippines');

    // Still on the details form — selecting the country alone doesn't trigger anything.
    expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
    expect(screen.getByText('Tell us about yourself')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Upload your lawyer ID');

    // On the lawyer-ID phase now — still not triggered until its own Continue is clicked.
    expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
  });

  it('advances straight to key generation (not back to an earlier phase) after skipping the IBP step', async () => {
    await reachLawyerIdWithPhoto('Philippines');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Scan Your IBP QR Code');

    await userEvent.click(screen.getByRole('button', { name: "Skip — I'll upload my ID card instead" }));

    // Continue was already clicked twice (details -> lawyer ID -> IBP scan) — skipping
    // should move forward to key generation, not back to a phase already confirmed.
    expect(await screen.findByText('Generate Your Keys')).toBeInTheDocument();
    expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
  });

  it('returns to the lawyer-ID phase via Previous, and does not re-trigger the IBP step on a second Continue', async () => {
    await reachLawyerIdWithPhoto('Philippines');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Scan Your IBP QR Code');

    await userEvent.click(screen.getByRole('button', { name: 'Previous' }));

    // Lands back on the lawyer-ID phase, not the details form — that's its
    // immediate predecessor now, and the uploaded photo is still there.
    expect(await screen.findByText('Upload your lawyer ID')).toBeInTheDocument();

    // Still Philippines — clicking Continue again should go straight to key
    // generation, not re-interrupt with the QR scan a second time.
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.queryByText('Scan Your IBP QR Code')).not.toBeInTheDocument();
    expect(await screen.findByText('Generate Your Keys')).toBeInTheDocument();
  });

  it('requires first name, last name, and country before Continue is enabled', async () => {
    render(
      <MemoryRouter>
        <AccountCreation />
      </MemoryRouter>
    );
    await userEvent.click(screen.getByRole('button', { name: "I'm ready — Start" }));
    await screen.findByText('Tell us about yourself');

    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    await userEvent.type(screen.getByLabelText('First name'), 'Juan');
    await userEvent.type(screen.getByLabelText('Last name'), 'Dela Cruz');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    await selectCountry('Japan');
    expect(screen.getByRole('button', { name: 'Continue' })).not.toBeDisabled();
  });
});

describe('AccountCreation — key generation and terminal screen', () => {
  beforeEach(() => {
    useAffidavitState.setState({
      formData: {
        npub: '', submissionId: null, firstName: '', middleInitial: '', lastName: '',
        country: '', address: '', idCardImage: '', lawyerRegistryWebsite: '',
        generatedPdfBlob: null, uploadedAffidavit: '',
      },
    });
    useIdState.setState({ formData: { id: '', liveCheckPhoto: '' } });
    mockedAxiosPost.mockReset().mockResolvedValue({ data: {} });
  });

  it('ends on a "Go to Login" terminal screen instead of advancing to a next step', async () => {
    await reachLawyerIdWithPhoto('Japan');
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
    await reachLawyerIdWithPhoto('Japan');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await screen.findByText('Generate Your Keys');

    await userEvent.click(screen.getByRole('button', { name: 'Generate Keys' }));
    await screen.findByRole('link', { name: 'Go to Login' });

    expect(useAffidavitState.getState().formData.firstName).toBe('');
    expect(useIdState.getState().formData.id).toBe('');
  });
});
