import { act, renderHook } from '@testing-library/react';

import { useChat } from '../../hooks/useChat';
import type { ChatSocketHandlers } from '../../components/Utils/chatSocket';

let capturedHandlers: ChatSocketHandlers | null = null;
const mockSend = jest.fn<boolean, [string]>();
const mockClose = jest.fn();

jest.mock('../../components/Utils/chatSocket', () => ({
  ChatSocket: jest.fn().mockImplementation((_peerNpub: string, handlers: ChatSocketHandlers) => {
    capturedHandlers = handlers;
    return { send: mockSend, close: mockClose };
  }),
}));

describe('useChat optimistic send', () => {
  beforeEach(() => {
    capturedHandlers = null;
    mockSend.mockReturnValue(true);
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
