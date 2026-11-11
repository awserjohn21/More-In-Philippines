import { EventStream, type EventStreamOptions } from '../../components/Utils/realtime/eventStream';

type Chunk = string | 'END';

/** A response whose body yields the given chunks, then stays open until `close()` is called. */
function streamingResponse(status: number, chunks: Chunk[] = []) {
  const encoder = new TextEncoder();
  const queue = [...chunks];
  let release: (() => void) | null = null;
  let closed = false;
  const reader = {
    read: jest.fn(async () => {
      const next = queue.shift();
      if (next === 'END' || closed) return { done: true, value: undefined };
      if (next !== undefined) return { done: false, value: encoder.encode(next) };
      await new Promise<void>((resolve) => { release = resolve; });
      return { done: true, value: undefined };
    }),
  };
  return {
    response: { ok: status >= 200 && status < 300, status, body: { getReader: () => reader } } as unknown as Response,
    close: () => { closed = true; release?.(); },
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function setup(overrides: Partial<EventStreamOptions> = {}) {
  const onEvent = jest.fn();
  const onOpen = jest.fn();
  const fetchImpl = jest.fn();
  const refreshToken = jest.fn(async () => 'fresh-token');
  let token: string | null = 'token-1';
  const stream = new EventStream({
    url: 'https://api.test/api/events',
    getToken: () => token,
    getAuthContext: () => 'client',
    refreshToken,
    onEvent,
    onOpen,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    ...overrides,
  });
  return { stream, onEvent, onOpen, fetchImpl, refreshToken, setToken: (t: string | null) => { token = t; } };
}

describe('EventStream', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('delivers named events', async () => {
    const { stream, onEvent, onOpen, fetchImpl } = setup();
    const body = streamingResponse(200, [': connected\n\n', 'event: booking.updated\ndata: {"booking_id":5}\n\n']);
    fetchImpl.mockResolvedValueOnce(body.response);

    stream.start();
    await flush();

    expect(onOpen).toHaveBeenCalledWith(false);
    expect(onEvent).toHaveBeenCalledWith('booking.updated', { booking_id: 5 });
    stream.stop();
  });

  it('sends Authorization and X-Auth-Context', async () => {
    const { stream, fetchImpl } = setup();
    fetchImpl.mockResolvedValueOnce(streamingResponse(200).response);

    stream.start();
    await flush();

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.test/api/events');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer token-1',
      'X-Auth-Context': 'client',
      Accept: 'text/event-stream',
    });
    stream.stop();
  });

  it('retries once with a refreshed token after 401', async () => {
    const { stream, fetchImpl, refreshToken, setToken } = setup();
    refreshToken.mockImplementationOnce(async () => { setToken('fresh-token'); return 'fresh-token'; });
    fetchImpl
      .mockResolvedValueOnce(streamingResponse(401).response)
      .mockResolvedValueOnce(streamingResponse(200).response);

    stream.start();
    await flush();

    expect(refreshToken).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][1].headers.Authorization).toBe('Bearer fresh-token');
    stream.stop();
  });

  it('stops when refresh returns null', async () => {
    const { stream, fetchImpl, refreshToken } = setup();
    refreshToken.mockResolvedValueOnce(null as unknown as string);
    fetchImpl.mockResolvedValue(streamingResponse(401).response);

    stream.start();
    await flush();
    jest.advanceTimersByTime(120_000);
    await flush();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reconnects with backoff and reports reconnected=true', async () => {
    const { stream, onOpen, fetchImpl } = setup();
    fetchImpl
      .mockResolvedValueOnce(streamingResponse(200, ['END']).response)
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(streamingResponse(200).response);

    stream.start();
    await flush();
    expect(onOpen).toHaveBeenLastCalledWith(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(999);
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    // The second attempt failed, so the wait doubles.
    jest.advanceTimersByTime(1_999);
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(1);
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(onOpen).toHaveBeenLastCalledWith(true);
    stream.stop();
  });

  /** Serves each body in turn, closing it when the stream aborts its request, as a real fetch does. */
  const serve = (fetchImpl: jest.Mock, bodies: ReturnType<typeof streamingResponse>[]) => {
    const queue = [...bodies];
    fetchImpl.mockImplementation((_url: string, init: RequestInit) => {
      const body = queue.shift() ?? streamingResponse(200);
      init.signal?.addEventListener('abort', body.close);
      return Promise.resolve(body.response);
    });
  };

  it('reconnects at once when the browser comes back online, and refetches', async () => {
    const { stream, onOpen, fetchImpl } = setup();
    serve(fetchImpl, [streamingResponse(200), streamingResponse(200)]);

    stream.start();
    await flush();
    const firstSignal: AbortSignal = fetchImpl.mock.calls[0][1].signal;

    window.dispatchEvent(new Event('online'));
    await flush();

    expect(firstSignal.aborted).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(onOpen).toHaveBeenLastCalledWith(true);

    // The aborted stream ending must not start a third connection.
    jest.advanceTimersByTime(5_000);
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    stream.stop();
  });

  it('reconnects when the server goes silent for longer than its heartbeat allows', async () => {
    const { stream, onOpen, fetchImpl } = setup();
    serve(fetchImpl, [streamingResponse(200, [': connected\n\n']), streamingResponse(200)]);

    stream.start();
    await flush();
    jest.advanceTimersByTime(59_000);
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1_000);
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(onOpen).toHaveBeenLastCalledWith(true);
    stream.stop();
  });

  it('keeps a connection that keeps sending heartbeats', async () => {
    const { stream, fetchImpl } = setup();
    const pings = Array.from({ length: 5 }, () => ': ping\n\n');
    const encoder = new TextEncoder();
    const gate: { release?: () => void } = {};
    const reader = {
      read: jest.fn(async () => {
        await new Promise<void>((r) => { gate.release = r; });
        const next = pings.shift();
        return next ? { done: false, value: encoder.encode(next) } : { done: true, value: undefined };
      }),
    };
    fetchImpl.mockResolvedValueOnce({ ok: true, status: 200, body: { getReader: () => reader } } as unknown as Response);

    stream.start();
    await flush();
    for (let i = 0; i < 4; i++) {
      jest.advanceTimersByTime(25_000);
      gate.release?.();
      await flush();
    }
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    stream.stop();
  });

  it('stops listening for online events after stop', async () => {
    const { stream, fetchImpl } = setup();
    serve(fetchImpl, [streamingResponse(200)]);
    stream.start();
    await flush();
    stream.stop();

    window.dispatchEvent(new Event('online'));
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('stop aborts the request', async () => {
    const { stream, fetchImpl } = setup();
    const body = streamingResponse(200);
    fetchImpl.mockResolvedValueOnce(body.response);

    stream.start();
    await flush();
    const signal: AbortSignal = fetchImpl.mock.calls[0][1].signal;
    expect(signal.aborted).toBe(false);

    stream.stop();
    body.close();
    await flush();
    expect(signal.aborted).toBe(true);
    jest.advanceTimersByTime(120_000);
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
