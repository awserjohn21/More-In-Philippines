import api from '../../components/Utils/apiClient';
import { useTokenState } from '../../components/States/AuthStates';
import { getNamespacedAccountInfo, setNamespacedAccountInfo } from '../../components/Utils/AuthContext';
import {
  GUEST_LINK_KEY,
  GUEST_NAME_KEY,
  GUEST_SESSION_KEY,
  endGuestVisit,
  guestKeyFor,
  isGuestVisit,
  resumeGuest,
} from '../../components/Guest/guestSession';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => 'error'),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };
const TOKEN = 'k3Vq9xY2aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456_-';

function startVisit() {
  sessionStorage.setItem(GUEST_LINK_KEY, TOKEN);
  sessionStorage.setItem(GUEST_SESSION_KEY, '42');
  sessionStorage.setItem(GUEST_NAME_KEY, 'Ana');
  useTokenState.getState().setAccessToken('jwt');
  setNamespacedAccountInfo('client', { pubkey: 'abc', signerType: 'nsec', nsec: 'nsec1x' });
}

describe('guestSession', () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedApi.get.mockResolvedValue({ data: { challenge: 'abc' } });
    localStorage.clear();
    sessionStorage.clear();
    useTokenState.getState().clearAccessToken();
  });

  it('endGuestVisit clears the token, the client account, the marker, the link and the key, and calls leave', async () => {
    startVisit();
    const key = guestKeyFor(TOKEN);
    mockedApi.post.mockResolvedValue({});

    await endGuestVisit();

    expect(mockedApi.post).toHaveBeenCalledWith('/api/guest/leave');
    expect(useTokenState.getState().accessToken).toBeNull();
    expect(getNamespacedAccountInfo('client')).toEqual({});
    expect(localStorage.getItem('accountInfo')).toBeNull();
    expect(sessionStorage.getItem(GUEST_SESSION_KEY)).toBeNull();
    expect(sessionStorage.getItem(GUEST_LINK_KEY)).toBeNull();
    expect(sessionStorage.getItem(GUEST_NAME_KEY)).toBeNull();
    expect(isGuestVisit()).toBe(false);
    expect(guestKeyFor(TOKEN)).not.toBe(key);
  });

  it("endGuestVisit leaves another account's un-namespaced copy alone", async () => {
    startVisit();
    localStorage.setItem('accountInfo', JSON.stringify({ pubkey: 'someone-else', signerType: 'nsec' }));
    mockedApi.post.mockResolvedValue({});

    await endGuestVisit();

    expect(JSON.parse(localStorage.getItem('accountInfo') as string).pubkey).toBe('someone-else');
  });

  it('endGuestVisit still signs the guest out when the server cannot be reached', async () => {
    startVisit();
    mockedApi.post.mockRejectedValue(new Error('offline'));

    await endGuestVisit();

    expect(useTokenState.getState().accessToken).toBeNull();
    expect(getNamespacedAccountInfo('client')).toEqual({});
  });

  it('resumeGuest re-opens the stored link with the stored key and name', async () => {
    sessionStorage.setItem(GUEST_LINK_KEY, TOKEN);
    sessionStorage.setItem(GUEST_NAME_KEY, 'Ana');
    const key = guestKeyFor(TOKEN);
    mockedApi.post.mockResolvedValue({ data: { token: 'jwt2', room_id: 42, npub: 'npub1x', display_name: 'Ana' } });

    expect(await resumeGuest()).toBe(true);

    const [url, body] = mockedApi.post.mock.calls[0];
    expect(url).toBe('/api/guest/redeem');
    expect(body.token).toBe(TOKEN);
    expect(body.display_name).toBe('Ana');
    expect(guestKeyFor(TOKEN)).toBe(key);
    expect(useTokenState.getState().accessToken).toBe('jwt2');
    expect(sessionStorage.getItem(GUEST_SESSION_KEY)).toBe('42');
  });

  it('two resumes at once (a page and its renew hook after a reload) share one sign-in', async () => {
    sessionStorage.setItem(GUEST_LINK_KEY, TOKEN);
    mockedApi.post.mockResolvedValue({ data: { token: 'jwt3', room_id: 42, npub: 'npub1x', display_name: 'Ana' } });

    const [a, b] = await Promise.all([resumeGuest(), resumeGuest()]);

    expect([a, b]).toEqual([true, true]);
    expect(mockedApi.get).toHaveBeenCalledTimes(1);
    expect(mockedApi.post).toHaveBeenCalledTimes(1);
  });

  it('resumeGuest does nothing for someone who is not a guest, or already has a session', async () => {
    expect(await resumeGuest()).toBe(false);
    sessionStorage.setItem(GUEST_LINK_KEY, TOKEN);
    useTokenState.getState().setAccessToken('jwt');
    expect(await resumeGuest()).toBe(true);
    expect(mockedApi.post).not.toHaveBeenCalled();
  });

  it('resumeGuest reports false when the link no longer lets the guest in', async () => {
    sessionStorage.setItem(GUEST_LINK_KEY, TOKEN);
    mockedApi.post.mockRejectedValue({ response: { data: { code: 'GUEST_LINK_CLOSED' } } });

    expect(await resumeGuest()).toBe(false);
    expect(useTokenState.getState().accessToken).toBeNull();
  });
});
