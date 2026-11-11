// Keeps one live connection to the server so booking screens and bells change the moment someone
// acts, without a reload. If it cannot connect, those screens stay as they were until the user
// reloads. This runs when the user signs in, reconnects by itself after Wi-Fi drops or the laptop
// wakes, and stops when they sign out.

import { parseSseChunk } from './sseParser';

export type RealtimeStatus = 'idle' | 'connecting' | 'open' | 'retrying';

export interface EventStreamOptions {
  url: string;
  getToken: () => string | null;
  getAuthContext: () => string | null | undefined;
  refreshToken: () => Promise<string | null>;
  onEvent: (type: string, data: unknown) => void;
  /** `reconnected` is true after a drop: events may have been missed, so views should refetch. */
  onOpen: (reconnected: boolean) => void;
  onStatus?: (status: RealtimeStatus) => void;
  fetchImpl?: typeof fetch;
}

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;
/**
 * The server pings every 25 s. A Wi-Fi drop or a sleeping laptop can leave the connection
 * looking open while nothing arrives (seen in a browser check: the bell never caught up after
 * going offline), so silence this long is treated as a dead connection.
 */
const SILENCE_LIMIT_MS = 60_000;

/**
 * Server-Sent Events over `fetch` rather than `EventSource`: `EventSource` cannot send an
 * `Authorization` header, so the access token would have to ride in the URL, where proxy and
 * server access logs would keep it.
 */
export class EventStream {
  private readonly opts: EventStreamOptions;
  private running = false;
  private everOpened = false;
  private retryDelay = FIRST_RETRY_MS;
  private controller: AbortController | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Bumped by every new connection. An aborted connection's read loop still finishes later, and
   * without this check it would schedule a retry beside the connection that replaced it.
   */
  private generation = 0;

  constructor(opts: EventStreamOptions) {
    this.opts = opts;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    if (typeof window !== 'undefined') window.addEventListener('online', this.onBrowserOnline);
    void this.connect(false);
  }

  stop(): void {
    this.running = false;
    this.generation++;
    if (typeof window !== 'undefined') window.removeEventListener('online', this.onBrowserOnline);
    this.controller?.abort();
    this.controller = null;
    this.clearTimers();
    this.opts.onStatus?.('idle');
  }

  private onBrowserOnline = () => this.reconnectNow();

  private reconnectNow(): void {
    if (!this.running) return;
    this.controller?.abort();
    this.clearTimers();
    this.retryDelay = FIRST_RETRY_MS;
    void this.connect(false);
  }

  private clearTimers(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.retryTimer = null;
    this.silenceTimer = null;
  }

  private armSilenceTimer(generation: number): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      this.silenceTimer = null;
      if (generation === this.generation) this.reconnectNow();
    }, SILENCE_LIMIT_MS);
  }

  private async connect(afterRefresh: boolean): Promise<void> {
    if (!this.running) return;
    const generation = ++this.generation;
    const token = this.opts.getToken();
    if (!token) {
      this.stop();
      return;
    }
    this.opts.onStatus?.(this.everOpened ? 'retrying' : 'connecting');

    const controller = new AbortController();
    this.controller = controller;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: 'text/event-stream',
    };
    const context = this.opts.getAuthContext();
    if (context) headers['X-Auth-Context'] = context;

    let response: Response;
    try {
      response = await (this.opts.fetchImpl ?? fetch)(this.opts.url, {
        headers,
        signal: controller.signal,
        cache: 'no-store',
      });
    } catch {
      if (generation === this.generation) this.scheduleRetry();
      return;
    }
    if (generation !== this.generation) return;

    // Access tokens live five minutes; one refresh covers an idle tab coming back. A second 401
    // means the session itself is gone, and retrying would only hammer the server.
    if (response.status === 401) {
      if (afterRefresh) {
        this.stop();
        return;
      }
      const fresh = await this.opts.refreshToken();
      if (generation !== this.generation) return;
      if (!fresh || !this.running) {
        this.stop();
        return;
      }
      void this.connect(true);
      return;
    }
    if (!response.ok || !response.body) {
      this.scheduleRetry();
      return;
    }

    const reconnected = this.everOpened;
    this.everOpened = true;
    this.retryDelay = FIRST_RETRY_MS;
    this.opts.onStatus?.('open');
    this.opts.onOpen(reconnected);
    this.armSilenceTimer(generation);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || generation !== this.generation) break;
        this.armSilenceTimer(generation);
        buffer += decoder.decode(value, { stream: true });
        const { events, rest } = parseSseChunk(buffer);
        buffer = rest;
        for (const event of events) this.opts.onEvent(event.type, event.data);
      }
    } catch {
      // A dropped connection surfaces here; the retry below handles it.
    }
    if (generation === this.generation) this.scheduleRetry();
  }

  private scheduleRetry(): void {
    if (!this.running) return;
    this.opts.onStatus?.('retrying');
    const delay = this.retryDelay;
    this.retryDelay = Math.min(this.retryDelay * 2, MAX_RETRY_MS);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect(false);
    }, delay);
  }
}
