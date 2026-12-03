import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import AccountSettings from '../../components/ProfileSettings/components/Account';
import api from '../../components/Utils/apiClient';
import { publishMetadata } from '../../components/Utils/NostrUtilsMan';

jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn(), put: jest.fn() } }));
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn() },
  extractApiError: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
jest.mock('../../components/Utils/NostrUtilsMan', () => ({ publishMetadata: jest.fn() }));
jest.mock('../../components/Utils/NostrUtilsExt', () => ({ publishMetadataExtension: jest.fn() }));
jest.mock('../../components/Utils/mediaUpload', () => ({ uploadMedia: jest.fn() }));
jest.mock('../../components/Utils/AuthContext', () => ({
  getNamespacedAccountInfo: () => ({ signerType: 'nsec', nsec: 'nsec1test' }),
  clearNamespacedAccountInfo: jest.fn(),
}));
jest.mock('../../components/Utils/AlertContext', () => ({ showAlert: jest.fn() }));
jest.mock('../../components/Utils/practiceAreas', () => ({
  usePracticeAreas: () => ({ areas: ['Litigation'], loading: false, error: false }),
}));
jest.mock('../../components/Chat/chatTabLock', () => ({ prepareChatForLogout: jest.fn() }));
jest.mock('../../components/Chat/chatLogoutGuard', () => ({ confirmLogoutClearsChat: jest.fn() }));
jest.mock('../../components/Utils/mlsEngineShared', () => ({
  resetSharedMlsEngine: jest.fn(),
  retireThisDevice: jest.fn(),
}));

const mockedApi = api as unknown as { get: jest.Mock; put: jest.Mock };
const mockedPublish = publishMetadata as jest.Mock;
const { showAlert } = jest.requireMock('../../components/Utils/AlertContext');

const noop = () => {};

function renderAccount(overrides: Record<string, unknown> = {}) {
  const props = {
    name: 'Juan dela Cruz',
    setName: noop,
    picture: null,
    setPicture: noop,
    preview: null,
    setPreview: noop,
    banner: null,
    setBanner: noop,
    bannerPreview: null,
    setBannerPreview: noop,
    lnUrl: '',
    bio: '',
    setBio: noop,
    address: '',
    setAddress: noop,
    country: '',
    npub: 'npub1test',
    isLawyer: false,
    practiceAreas: [],
    setPracticeAreas: noop,
    practicingSince: '',
    setPracticingSince: noop,
    ...overrides,
  };
  return render(
    <MemoryRouter>
      <AccountSettings {...(props as React.ComponentProps<typeof AccountSettings>)} />
    </MemoryRouter>,
  );
}

const countryField = () => screen.getByRole('combobox', { name: 'Country' }) as HTMLInputElement;
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Update Profile' }));
const countryPuts = () => mockedApi.put.mock.calls.filter(([url]) => url === '/api/account/country');

async function pickCountry(label: string) {
  fireEvent.mouseDown(countryField());
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(label) }));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedApi.get.mockImplementation((url: string) =>
    url === '/api/account/country' ? Promise.resolve({ data: { country: 'PH' } }) : Promise.reject(new Error('unexpected')),
  );
  mockedApi.put.mockImplementation((url: string, body: { country?: string }) =>
    url === '/api/account/country' ? Promise.resolve({ data: { country: body.country } }) : Promise.resolve({ status: 204 }),
  );
  mockedPublish.mockResolvedValue(undefined);
});

test('the saved country shows in the Country field', async () => {
  renderAccount();

  await waitFor(() => expect(countryField().value).toBe('🇵🇭 Philippines'));
});

test('picking a country and pressing Update Profile saves it', async () => {
  renderAccount();
  await waitFor(() => expect(countryField().value).toBe('🇵🇭 Philippines'));

  await pickCountry('Japan');
  save();

  await waitFor(() => expect(showAlert).toHaveBeenCalledWith('Profile updated!', 'success'));
  expect(countryPuts()).toEqual([['/api/account/country', { country: 'JP' }]]);
  expect(mockedPublish).toHaveBeenCalled();
  expect(countryField().value).toBe('🇯🇵 Japan');
});

test('an unchanged country is not re-saved', async () => {
  renderAccount();
  await waitFor(() => expect(countryField().value).toBe('🇵🇭 Philippines'));

  save();

  await waitFor(() => expect(showAlert).toHaveBeenCalledWith('Profile updated!', 'success'));
  expect(countryPuts()).toEqual([]);
});

test('a failed country save stops the profile save and says why', async () => {
  mockedApi.put.mockImplementation((url: string) =>
    url === '/api/account/country' ? Promise.reject(new Error('server down')) : Promise.resolve({ status: 204 }),
  );
  renderAccount();
  await waitFor(() => expect(countryField().value).toBe('🇵🇭 Philippines'));

  await pickCountry('Japan');
  save();

  await waitFor(() =>
    expect(showAlert).toHaveBeenCalledWith(expect.stringContaining('country could not be saved'), 'danger'),
  );
  expect(showAlert.mock.calls[0][0]).toContain('server down');
  expect(mockedPublish).not.toHaveBeenCalled();
});

test('no saved country: the field is empty and Update Profile sends no country', async () => {
  mockedApi.get.mockResolvedValue({ data: { country: null } });
  renderAccount();
  await waitFor(() => expect(countryField()).not.toBeDisabled());

  expect(countryField().value).toBe('');
  save();

  await waitFor(() => expect(showAlert).toHaveBeenCalledWith('Profile updated!', 'success'));
  expect(countryPuts()).toEqual([]);
});
