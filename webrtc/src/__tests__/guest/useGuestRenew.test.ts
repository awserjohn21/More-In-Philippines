import { act, renderHook } from '@testing-library/react';

import { useGuestRenew } from '../../components/Guest/useGuestRenew';
import api from '../../components/Utils/apiClient';
import { useTokenState } from '../../components/States/AuthStates';
import { endGuestVisit, resumeGuest } from '../../components/Guest/guestSession';

jest.mock('../../components/Guest/guestSession', () => ({
  ...jest.requireActual('../../components/Guest/guestSession'),
  resumeGuest: jest.fn(),
  endGuestVisit: jest.fn().mockResolvedValue(undefined),
}));
const mockedResume = resumeGuest as jest.Mock;
const mockedEnd = endGuestVisit as jest.Mock;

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
    mockedResume.mockReset();
    mockedEnd.mockClear();
    sessionStorage.clear();
    useTokenState.getState().setAccessToken('jwt');
  });
  afterEach(() => jest.useRealTimers());

  it('does nothing outside a guest session', async () => {
    const { result } = renderHook(() => useGuestRenew('42', jest.fn()));
    await act(async () => { jest.advanceTimersByTime(120_000); });
    expect(post).not.toHaveBeenCalled();
    expect(result.current).toBe(true);
  });

  it('resumes before the first ping after a reload, and is not ready until it has', async () => {
    sessionStorage.setItem('moreinlaw.guestSession', '42');
    useTokenState.getState().clearAccessToken();
    let finish: (ok: boolean) => void = () => {};
    mockedResume.mockImplementation(() => new Promise<boolean>((r) => { finish = r; }));
    post.mockResolvedValue({ data: { token: 'fresh', room_id: 42 } });
    const { result } = renderHook(() => useGuestRenew('42', jest.fn()));
    await act(async () => {});
    expect(result.current).toBe(false);
    expect(post).not.toHaveBeenCalled();

    await act(async () => { useTokenState.getState().setAccessToken('jwt2'); finish(true); });
    expect(result.current).toBe(true);
    expect(post).toHaveBeenCalledWith('/api/guest/renew');
  });

  it('ends the visit when the reload cannot be resumed', async () => {
    sessionStorage.setItem('moreinlaw.guestSession', '42');
    useTokenState.getState().clearAccessToken();
    mockedResume.mockResolvedValue(false);
    const onClosed = jest.fn();
    renderHook(() => useGuestRenew('42', onClosed));
    await act(async () => {});

    expect(mockedEnd).toHaveBeenCalled();
    expect(onClosed).toHaveBeenCalled();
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
    expect(mockedEnd).toHaveBeenCalled();
  });
});
