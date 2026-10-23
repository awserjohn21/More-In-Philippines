import { renderHook, waitFor, act } from '@testing-library/react';
import { useUnreadMessages, triggerUnreadRefresh } from '../../hooks/useUnreadMessages';

let mockTransport: 'websocket' | 'nostr' | 'mls' = 'websocket';
jest.mock('../../config/api', () => ({
  ...jest.requireActual('../../config/api'),
  get CHAT_TRANSPORT() { return mockTransport; },
}));

jest.mock('../../components/Utils/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
  extractApiErrorCode: jest.fn(() => undefined),
}));

import api, { extractApiErrorCode } from '../../components/Utils/apiClient';

const mockedGet = api.get as jest.Mock;
const mockedCode = extractApiErrorCode as jest.Mock;

const CACHE_KEY = 'test_unread';

const conversations = (...counts: number[]) => ({
  data: { conversations: counts.map((unread_count) => ({ unread_count })) },
});

describe('useUnreadMessages', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockedGet.mockReset();
    mockedCode.mockReset().mockReturnValue(undefined);
    localStorage.clear();
    mockTransport = 'websocket';
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('warm-starts from the cache before the first response arrives', () => {
    localStorage.setItem(CACHE_KEY, '7');
    mockedGet.mockReturnValue(new Promise(() => {}));

    const { result } = renderHook(() => useUnreadMessages(CACHE_KEY));

    expect(result.current.unread).toBe(7);
  });

  it('sums unread_count across conversations and writes the cache', async () => {
    mockedGet.mockResolvedValue(conversations(2, 3, 0));

    const { result } = renderHook(() => useUnreadMessages(CACHE_KEY));

    await waitFor(() => expect(result.current.unread).toBe(5));
    expect(localStorage.getItem(CACHE_KEY)).toBe('5');
  });

  it('ignores the server count in end-to-end chat, where only app-written notices ever reached it', async () => {
    mockTransport = 'mls';
    mockedGet.mockResolvedValue(conversations(2, 3));

    const { result } = renderHook(() => useUnreadMessages(CACHE_KEY));

    await waitFor(() => expect(localStorage.getItem(CACHE_KEY)).toBe('0'));
    expect(result.current.unread).toBe(0);
  });

  it('polls again on the interval', async () => {
    mockedGet.mockResolvedValueOnce(conversations(1)).mockResolvedValueOnce(conversations(4));

    const { result } = renderHook(() => useUnreadMessages(CACHE_KEY));
    await waitFor(() => expect(result.current.unread).toBe(1));

    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });

    await waitFor(() => expect(result.current.unread).toBe(4));
  });

  it('stops polling permanently once chat access is denied', async () => {
    mockedGet.mockRejectedValue(new Error('forbidden'));
    mockedCode.mockReturnValue('CHAT_ACCESS_DENIED');

    renderHook(() => useUnreadMessages(CACHE_KEY));
    await waitFor(() => expect(mockedGet).toHaveBeenCalledTimes(1));

    await act(async () => {
      jest.advanceTimersByTime(120_000);
    });

    expect(mockedGet).toHaveBeenCalledTimes(1);
  });

  it('keeps retrying after an ordinary failure', async () => {
    mockedGet.mockRejectedValue(new Error('network'));

    renderHook(() => useUnreadMessages(CACHE_KEY));
    await waitFor(() => expect(mockedGet).toHaveBeenCalledTimes(1));

    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });

    await waitFor(() => expect(mockedGet).toHaveBeenCalledTimes(2));
  });

  it('clearUnread zeroes the badge and the cache', async () => {
    mockedGet.mockResolvedValue(conversations(6));

    const { result } = renderHook(() => useUnreadMessages(CACHE_KEY));
    await waitFor(() => expect(result.current.unread).toBe(6));

    act(() => {
      result.current.clearUnread();
    });

    expect(result.current.unread).toBe(0);
    expect(localStorage.getItem(CACHE_KEY)).toBe('0');
  });

  it('picks up a count another tab wrote', async () => {
    mockedGet.mockResolvedValue(conversations(1));

    const { result } = renderHook(() => useUnreadMessages(CACHE_KEY));
    await waitFor(() => expect(result.current.unread).toBe(1));

    act(() => {
      localStorage.setItem(CACHE_KEY, '9');
      window.dispatchEvent(new StorageEvent('storage', { key: CACHE_KEY }));
    });

    expect(result.current.unread).toBe(9);
  });

  it('triggerUnreadRefresh() re-fetches immediately, not just on the 30s interval', async () => {
    mockedGet.mockResolvedValueOnce(conversations(1)).mockResolvedValueOnce(conversations(8));

    const { result } = renderHook(() => useUnreadMessages(CACHE_KEY));
    await waitFor(() => expect(result.current.unread).toBe(1));
    expect(mockedGet).toHaveBeenCalledTimes(1);

    act(() => {
      triggerUnreadRefresh(); // e.g. MlsPresence saw a brand-new welcome in the background
    });

    await waitFor(() => expect(result.current.unread).toBe(8));
    expect(mockedGet).toHaveBeenCalledTimes(2); // did not wait for the 30s poll
  });
});
