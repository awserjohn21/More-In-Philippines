import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';

import AccountSettings from '../../components/ProfileSettings/components/Account';
import api from '../../components/Utils/apiClient';
import { publishMetadata } from '../../components/Utils/NostrUtilsMan';

jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn(), put: jest.fn() } }));
jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), put: jest.fn() },
  extractApiError: (e: unknown) => String(e),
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

const mockedApi = api as unknown as { put: jest.Mock };
const mockedAxios = axios as unknown as { post: jest.Mock };
const mockedPublish = publishMetadata as jest.Mock;

const noop = () => {};

function renderAccount(overrides: Record<string, unknown> = {}) {
  const props = {
    name: 'Atty. Reyes',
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
    country: 'Philippines',
    npub: 'npub1test',
    isLawyer: true,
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

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Update Profile' }));

function practiceDetailsCall() {
  return mockedApi.put.mock.calls.find(([url]) => url === '/api/profile/practice_details');
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedApi.put.mockResolvedValue({ status: 204 });
  mockedPublish.mockResolvedValue(undefined);
});

test('saving sends the geocoded geohash and the year, and publishes the year in the Nostr profile', async () => {
  mockedAxios.post.mockResolvedValue({ data: { geohash: 'wdw4dg', label: { municipality: 'Cebu City' } } });
  renderAccount({ address: '1 Colon St, Cebu', practicingSince: '2014' });

  save();

  await waitFor(() => expect(practiceDetailsCall()).toBeDefined());
  expect(practiceDetailsCall()![1]).toEqual({ geohash: 'wdw4dg', practicing_since: 2014 });
  expect(mockedPublish.mock.calls[0][1]).toMatchObject({ practicingSince: 2014 });
});

test('a failed geocode leaves the stored geohash alone: no geohash is sent', async () => {
  mockedAxios.post.mockRejectedValue(new Error('geocoder down'));
  renderAccount({ address: '1 Colon St, Cebu', practicingSince: '2014' });

  save();

  await waitFor(() => expect(practiceDetailsCall()).toBeDefined());
  expect(practiceDetailsCall()![1]).toEqual({ practicing_since: 2014 });
});

test('geohash and year are optional: a blank address and year clear them and the save still succeeds', async () => {
  const { showAlert } = jest.requireMock('../../components/Utils/AlertContext');
  renderAccount({ address: '', practicingSince: '' });

  save();

  await waitFor(() => expect(showAlert).toHaveBeenCalledWith('Profile updated!', 'success'));
  expect(practiceDetailsCall()![1]).toEqual({ geohash: '', practicing_since: null });
  expect(mockedPublish.mock.calls[0][1].practicingSince).toBeUndefined();
});

test('a failure storing the details does not fail the profile save', async () => {
  mockedApi.put.mockImplementation((url: string) =>
    url === '/api/profile/practice_details' ? Promise.reject(new Error('500')) : Promise.resolve({ status: 204 }),
  );
  const { showAlert } = jest.requireMock('../../components/Utils/AlertContext');
  renderAccount({ practicingSince: '2014' });

  save();

  await waitFor(() => expect(showAlert).toHaveBeenCalledWith('Profile updated!', 'success'));
});

test('a client has no year field and sends no practice details', async () => {
  renderAccount({ isLawyer: false });

  expect(screen.queryByLabelText(/year admitted/i)).toBeNull();
  save();

  await waitFor(() => expect(mockedPublish).toHaveBeenCalled());
  expect(practiceDetailsCall()).toBeUndefined();
});

test('a lawyer sees an optional year field', () => {
  renderAccount();

  const field = screen.getByLabelText(/year admitted to the bar/i);
  expect(field).not.toBeRequired();
});

test.each(['201', '2099'])('a year of "%s" shows an error and blocks the save: nothing is published or sent', async (year) => {
  const { showAlert } = jest.requireMock('../../components/Utils/AlertContext');
  renderAccount({ address: '1 Colon St, Cebu', practicingSince: year });

  expect(screen.getByText(/enter a year from 1900 to \d{4}, or leave it blank/i)).toBeTruthy();
  save();

  await waitFor(() => expect(showAlert).toHaveBeenCalledWith(expect.stringMatching(/enter a year from 1900/i), 'danger'));
  expect(mockedPublish).not.toHaveBeenCalled();
  expect(mockedAxios.post).not.toHaveBeenCalled();
  expect(practiceDetailsCall()).toBeUndefined();
});
