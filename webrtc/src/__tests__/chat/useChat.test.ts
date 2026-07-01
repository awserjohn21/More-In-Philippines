import { act, renderHook } from '@testing-library/react';

import { useChat } from '../../hooks/useChat';
import type { ChatSocketHandlers, ChatMessage } from '../../components/Utils/chatSocket';
import { getCachedMessages, putCachedMessages } from '../../components/Utils/chatCache';
import { useTokenState } from '../../components/States/AuthStates';

let capturedHandlers: ChatSocketHandlers | null = null;
const mockSend = jest.fn<boolean, [string]>();
const mockClose = jest.fn();

jest.mock('../../components/Utils/chatSocket', () => ({
  ChatSocket: jest.fn().mockImplementation((_peerNpub: string, handlers: ChatSocketHandlers) => {
    capturedHandlers = handlers;
    return { send: mockSend, close: mockClose };
  }),
}));

jest.mock('../../components/Utils/chatCache', () => ({
  getCachedMessages: jest.fn(),
  putCachedMessages: jest.fn(),
}));

const mockGetCachedMessages = getCachedMessages as jest.MockedFunction<typeof getCachedMessages>;
const mockPutCachedMessages = putCachedMessages as jest.MockedFunction<typeof putCachedMessages>;

describe('useChat optimistic send', () => {
  beforeEach(() => {
    capturedHandlers = null;
    mockSend.mockReturnValue(true);
    mockGetCachedMessages.mockResolvedValue([]);
    mockPutCachedMessages.mockResolvedValue(undefined);
  });

  it('renders a sent message instantly with a sending state', () => {
    const { result } = renderHook(() => useChat('npub1peer', 42));

    act(() => {
      result.current.sendMessage('hello there');
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      body: 'hello there',
      status: 'sending',
      sender_user_id: -1, // sentinel: always distinct from a real peerUserId
    });
    expect(mockSend).toHaveBeenCalledWith('hello there');
  });

  it('reconciles the optimistic entry once the server echo arrives, with no duplicate', () => {
    const { result } = renderHook(() => useChat('npub1peer', 42));

    act(() => {
      result.current.sendMessage('hello there');
    });
    expect(result.current.messages).toHaveLength(1);

    act(() => {
      capturedHandlers?.onMessage?.({
        id: 101,
        conversation_id: 5,
        sender_user_id: 7, // "mine" per peerUserId=42, even though not the sentinel id
        body: 'hello there',
        created_at: new Date().toISOString(),
      });
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0].id).toBe(101);
    expect(result.current.messages[0].status).toBeUndefined();
  });

  it('marks the message failed immediately when the socket is not open', () => {
    mockSend.mockReturnValue(false);
    const { result } = renderHook(() => useChat('npub1peer', 42));

    act(() => {
      result.current.sendMessage('will not send');
    });

    expect(result.current.messages[0].status).toBe('failed');
  });

  it('marks the message failed after a timeout with no echo', () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => useChat('npub1peer', 42));

    act(() => {
      result.current.sendMessage('slow message');
    });
    expect(result.current.messages[0].status).toBe('sending');

    act(() => {
      jest.advanceTimersByTime(9_000);
    });

    expect(result.current.messages[0].status).toBe('failed');
    jest.useRealTimers();
  });

  it('retryMessage resends a failed message and clears the failed state', () => {
    mockSend.mockReturnValueOnce(false);
    const { result } = renderHook(() => useChat('npub1peer', 42));

    act(() => {
      result.current.sendMessage('retry me');
    });
    const clientId = result.current.messages[0].clientId!;
    expect(result.current.messages[0].status).toBe('failed');

    mockSend.mockReturnValue(true);
    act(() => {
      result.current.retryMessage(clientId);
    });

    expect(result.current.messages[0].status).toBe('sending');
    expect(mockSend).toHaveBeenLastCalledWith('retry me');
  });
});

describe('useChat IndexedDB cache integration', () => {
  const cachedMsg: ChatMessage = {
    id: 5,
    conversation_id: 1,
    sender_user_id: 7,
    body: 'cached hello',
    created_at: new Date().toISOString(),
  };

  beforeEach(() => {
    capturedHandlers = null;
    mockSend.mockReturnValue(true);
    mockGetCachedMessages.mockResolvedValue([]);
    mockPutCachedMessages.mockResolvedValue(undefined);
    useTokenState.setState({ npub: 'npubMe' });
  });

  it('paints from the cache immediately, ahead of history arriving', async () => {
    mockGetCachedMessages.mockResolvedValue([cachedMsg]);

    const { result } = renderHook(() => useChat('npub1peer', 42));
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.messages).toEqual([cachedMsg]);
    expect(mockGetCachedMessages).toHaveBeenCalledWith('npubMe', 'npub1peer');
  });

  it('does not let a late-resolving cache read clobber real history that already arrived', async () => {
    let resolveCache: (value: ChatMessage[]) => void = () => {};
    mockGetCachedMessages.mockReturnValue(
      new Promise((resolve) => {
        resolveCache = resolve;
      }),
    );

    const { result } = renderHook(() => useChat('npub1peer', 42));
    const realHistory: ChatMessage[] = [
      { id: 9, conversation_id: 1, sender_user_id: 7, body: 'real', created_at: new Date().toISOString() },
    ];
    act(() => {
      capturedHandlers?.onHistory?.(realHistory);
    });
    expect(result.current.messages).toEqual(realHistory);

    await act(async () => {
      resolveCache([cachedMsg]);
      await Promise.resolve();
    });

    expect(result.current.messages).toEqual(realHistory);
  });

  it('writes history and incoming messages through to the cache', () => {
    renderHook(() => useChat('npub1peer', 42));

    const history: ChatMessage[] = [
      { id: 1, conversation_id: 1, sender_user_id: 7, body: 'a', created_at: new Date().toISOString() },
    ];
    act(() => {
      capturedHandlers?.onHistory?.(history);
    });
    expect(mockPutCachedMessages).toHaveBeenCalledWith('npubMe', 'npub1peer', history);

    const incoming: ChatMessage = {
      id: 2,
      conversation_id: 1,
      sender_user_id: 7,
      body: 'b',
      created_at: new Date().toISOString(),
    };
    act(() => {
      capturedHandlers?.onMessage?.(incoming);
    });
    expect(mockPutCachedMessages).toHaveBeenCalledWith('npubMe', 'npub1peer', [incoming]);
  });

  it('skips the cache entirely when there is no logged-in npub', async () => {
    useTokenState.setState({ npub: null });

    renderHook(() => useChat('npub1peer', 42));
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockGetCachedMessages).not.toHaveBeenCalled();
  });
});
