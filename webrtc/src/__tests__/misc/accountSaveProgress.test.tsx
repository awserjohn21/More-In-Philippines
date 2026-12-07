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
const mockedAxios = axios as unknown as { post: jest.Mock };
const mockedPublish = publishMetadata as jest.Mock;
const { showAlert } = jest.requireMock('../../components/Utils/AlertContext');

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
    address: '1 Colon St, Cebu',
    setAddress: noop,
    country: '',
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

const updateButton = () => screen.getByRole('button', { name: 'Update Profile' });
const save = () => fireEvent.click(updateButton());

/** Holds the profile publish open so the box can be looked at mid-save. */
function holdPublish() {
  let finish: (ok: boolean) => void = () => {};
  mockedPublish.mockImplementation(
    () => new Promise<void>((resolve, reject) => { finish = (ok) => (ok ? resolve() : reject(new Error('relay down'))); }),
  );
  return (ok = true) => finish(ok);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedApi.get.mockResolvedValue({ data: { country: 'PH' } });
  mockedApi.put.mockResolvedValue({ status: 204 });
  mockedAxios.post.mockResolvedValue({ data: { geohash: 'wdw4dg', label: { municipality: 'Cebu City' } } });
  mockedPublish.mockResolvedValue(undefined);
});

test('while saving, the box shows finished, current and upcoming steps', async () => {
  holdPublish();
  renderAccount();

  save();

  expect(await screen.findByText('Saving your changes')).toBeInTheDocument();
  expect(await screen.findByText('Saving your profile…')).toBeInTheDocument();
  expect(screen.getByText('Address found')).toBeInTheDocument();
  expect(screen.getByText('Update your lawyer card')).toBeInTheDocument();
  expect(screen.getByText('Keep this page open.')).toBeInTheDocument();
});

test('Update Profile is disabled while saving and a second submit does not publish twice', async () => {
  holdPublish();
  renderAccount();

  save();
  await screen.findByText('Saving your profile…');

  expect(updateButton()).toBeDisabled();
  fireEvent.submit(updateButton().closest('form')!);
  expect(mockedPublish).toHaveBeenCalledTimes(1);
});

test('on success the toast shows, the box says All saved, then goes away', async () => {
  const finish = holdPublish();
  renderAccount();

  save();
  await screen.findByText('Saving your profile…');
  finish();

  await waitFor(() => expect(showAlert).toHaveBeenCalledWith('Profile updated!', 'success'));
  expect(await screen.findByText('All saved')).toBeInTheDocument();
  expect(screen.getByText('Lawyer card updated')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText('All saved')).toBeNull(), { timeout: 2000 });
  expect(updateButton()).not.toBeDisabled();
});

test('a failed publish removes the box at once and shows the error', async () => {
  const finish = holdPublish();
  renderAccount();

  save();
  await screen.findByText('Saving your profile…');
  finish(false);

  await waitFor(() => expect(showAlert).toHaveBeenCalledWith('Error updating profile!', 'danger'));
  expect(screen.queryByText('Saving your changes')).toBeNull();
  expect(updateButton()).not.toBeDisabled();
});

test('a failed address lookup reads "Address not found on the map" and the save goes on', async () => {
  mockedAxios.post.mockRejectedValue(new Error('geocoder down'));
  holdPublish();
  renderAccount();

  save();

  expect(await screen.findByText('Address not found on the map')).toBeInTheDocument();
  expect(screen.getByText('Saving your profile…')).toBeInTheDocument();
});

test('a client sees no lawyer card step', async () => {
  holdPublish();
  renderAccount({ isLawyer: false });

  save();

  await screen.findByText('Saving your profile…');
  expect(screen.queryByText(/lawyer card/i)).toBeNull();
});
