import axios from 'axios';
import { refreshAccessToken } from '../../components/Utils/apiClient';
import { useTokenState } from '../../components/States/AuthStates';

// A guest's page renews through the guest endpoint: guests have no refresh cookie, so the normal
// refresh always fails, and failing used to wipe the guest's token mid-knock, leaving them unable
// to join after the lawyer admitted them.
describe('refreshing a guest session', () => {
  let post: jest.SpyInstance;

  beforeEach(() => {
    sessionStorage.clear();
    // A guest's page runs as a client, exactly as JoinByLink sets it up.
    useTokenState.getState().setAuthContext('client');
    useTokenState.getState().setAccessToken('guest-jwt');
    post = jest.spyOn(axios, 'post');
  });
  afterEach(() => post.mockRestore());

  it('asks the guest renew endpoint, not the login refresh, and keeps the fresh token', async () => {
    sessionStorage.setItem('moreinlaw.guestSession', '42');
    post.mockResolvedValue({ data: { token: 'renewed-jwt', room_id: 42 } });

    expect(await refreshAccessToken()).toBe('renewed-jwt');

    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toMatch(/\/api\/guest\/renew$/);
    expect(post.mock.calls[0][2].headers.Authorization).toBe('Bearer guest-jwt');
    expect(useTokenState.getState().accessToken).toBe('renewed-jwt');
  });

  it('never wipes the guest token when renewing fails', async () => {
    sessionStorage.setItem('moreinlaw.guestSession', '42');
    post.mockRejectedValue({ response: { status: 403 } });

    await refreshAccessToken();

    expect(useTokenState.getState().accessToken).toBe('guest-jwt');
  });

  it('still uses the login refresh for everyone else', async () => {
    post.mockResolvedValue({ data: { token: 'client-jwt' } });

    await refreshAccessToken();

    expect(post.mock.calls[0][0]).toMatch(/\/api\/login\/refresh$/);
  });
});
