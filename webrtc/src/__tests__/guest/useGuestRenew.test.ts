import { act, renderHook } from '@testing-library/react';

import { useGuestRenew } from '../../components/Guest/useGuestRenew';
import api from '../../components/Utils/apiClient';
import { useTokenState } from '../../components/States/AuthStates';

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { post: jest.fn() },
  extractApiErrorCode: jest.fn((err: { response?: { data?: { code?: string } } }) => err?.response?.data?.code),
}));

const post = (api as unknown as { post: jest.Mock }).post;

describe('useGuestRenew', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    post.mockReset();
    sessionStorage.clear();
  });
  afterEach(() => jest.useRealTimers());

  it('does nothing outside a guest session', async () => {
    renderHook(() => useGuestRenew('42', jest.fn()));
    await act(async () => { jest.advanceTimersByTime(120_000); });
    expect(post).not.toHaveBeenCalled();
  });

  it('pings every minute and swaps in the fresh session', async () => {
    sessionStorage.setItem('moreinlaw.guestSession', '42');
    post.mockResolvedValue({ data: { token: 'fresh', room_id: 42 } });
    renderHook(() => useGuestRenew('42', jest.fn()));
    await act(async () => {});
    await act(async () => { jest.advanceTimersByTime(60_000); });

    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledWith('/api/guest/renew');
    expect(useTokenState.getState().accessToken).toBe('fresh');
  });

  it('reports a closed link so the page can leave the room', async () => {
    sessionStorage.setItem('moreinlaw.guestSession', '42');
    post.mockRejectedValue({ response: { data: { code: 'GUEST_LINK_CLOSED' } } });
    const onClosed = jest.fn();
    renderHook(() => useGuestRenew('42', onClosed));
    await act(async () => {});

    expect(onClosed).toHaveBeenCalled();
    expect(sessionStorage.getItem('moreinlaw.guestSession')).toBeNull();
  });
});
