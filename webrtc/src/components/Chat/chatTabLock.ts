// Keeps chat running in one browser tab per account. The first tab to log in takes the browser's
// lock for that account and runs chat; another tab of the same account shows "Chat is open in
// another tab" with a "Use it here" button. Opening a conversation or joining a call in a tab
// moves chat there: the old tab saves its keys and stops before the new one loads them, so no
// message is ever sent from two tabs. If chat won't move to a tab, or two tabs both think they
// have it, start here.
import { useChatOwnership, type ChatOwnership } from "./chatOwnership";

export type { ChatOwnership } from "./chatOwnership";

/** How long a takeover waits for the old tab to hand over before taking the lock anyway. */
export const TAKEOVER_TIMEOUT_MS = 5_000;
/** How often a tab without chat checks whether the owner tab is gone (closed or crashed). */
export const RECLAIM_POLL_MS = 10_000;
/** The most a logout waits for the owner tab to save and stop. */
export const LOGOUT_WAIT_MS = 3_000;
/** After "owner-gone", how long a tab waits in line for the lock before leaving it to the poll. */
export const CLAIM_AFTER_OWNER_GONE_MS = 2_000;

interface LockOptions {
  ifAvailable?: boolean;
  steal?: boolean;
  signal?: AbortSignal;
}

/** The slice of the Web Locks API this uses (`navigator.locks`), so tests can supply a fake. */
export interface LockManagerLike {
  request(name: string, options: LockOptions, callback: (lock: unknown) => unknown): Promise<unknown>;
  query?(): Promise<{ held?: { name?: string }[] }>;
}

/** The slice of `BroadcastChannel` this uses. */
export interface ChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

type TabMessageType = "takeover-request" | "owner-gone" | "logout" | "released";
type TabMessage = { type: TabMessageType; from: string };

export interface ChatTabLock {
  readonly npub: string;
  status(): ChatOwnership;
  /** Takes chat if no tab has it; with `takeOver`, also asks the owner tab to hand it over. */
  ensure(options?: { takeOver?: boolean }): Promise<ChatOwnership>;
  takeOver(): Promise<void>;
  /** Makes whichever tab owns chat save and stop, and stops every tab from claiming it again. */
  prepareForLogout(): Promise<void>;
  /** This tab is closing: free the lock and let another tab claim it. */
  stop(): void;
}

export function createChatTabLock({
  npub,
  locks,
  createChannel,
  onRelease,
  onStatus,
  tabId = Math.random().toString(36).slice(2),
}: {
  npub: string;
  locks: LockManagerLike | null;
  createChannel: (name: string) => ChannelLike | null;
  /** Save and stop chat in this tab. "lost" means another tab already took the lock. */
  onRelease: (mode: "handover" | "lost") => Promise<void>;
  onStatus: (status: ChatOwnership) => void;
  tabId?: string;
}): ChatTabLock {
  const name = `moreinlaw-chat:${npub}`;
  let status: ChatOwnership = "off";
  let releaseHeld: (() => void) | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  let acquiring: Promise<boolean> | null = null;
  let handingOver: Promise<void> | null = null;
  let takingOver: Promise<void> | null = null;
  const releasedWaiters: (() => void)[] = [];
  const channel = locks ? createChannel(name) : null;

  const currentStatus = (): ChatOwnership => status;
  const setStatus = (next: ChatOwnership) => {
    if (status === next) return;
    status = next;
    onStatus(next);
  };
  const post = (type: TabMessageType) => channel?.postMessage({ type, from: tabId } satisfies TabMessage);

  const stopPolling = () => {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
  };
  const startPolling = () => {
    if (pollTimer || stopped || !locks) return;
    pollTimer = setInterval(() => {
      if (status === "elsewhere" && !stopped) void acquire("ifAvailable");
    }, RECLAIM_POLL_MS);
  };

  const loseOwnership = async () => {
    releaseHeld = null;
    setStatus("elsewhere");
    console.warn("[mls] another tab took chat without waiting; this tab has stopped chat");
    await onRelease("lost");
    startPolling();
  };

  /** Resolves true once this tab holds the lock, which it then keeps until `releaseHeld`. */
  const acquire = (mode: "ifAvailable" | "queued" | "steal", signal?: AbortSignal) =>
    new Promise<boolean>((resolve) => {
      let held = false;
      const options: LockOptions = mode === "ifAvailable" ? { ifAvailable: true } : mode === "steal" ? { steal: true } : { signal };
      locks!
        .request(name, options, async (lock) => {
          if (!lock || (stopped && mode !== "steal")) {
            resolve(false);
            return;
          }
          held = true;
          stopPolling();
          setStatus("owner");
          resolve(true);
          await new Promise<void>((r) => {
            releaseHeld = r;
          });
        })
        .catch(() => {
          // Rejected while held: another tab stole the lock. Rejected while queued: our own
          // takeover gave up waiting and is about to steal instead.
          if (held) {
            if (status === "owner") void loseOwnership();
          } else {
            resolve(false);
          }
        });
    });

  const handOver = (): Promise<void> => {
    if (status !== "owner") return handingOver ?? Promise.resolve();
    handingOver = (async () => {
      setStatus("elsewhere");
      try {
        await onRelease("handover");
      } finally {
        const release = releaseHeld;
        releaseHeld = null;
        release?.();
        handingOver = null;
        startPolling();
      }
    })();
    return handingOver;
  };

  const takeOver = (): Promise<void> => {
    if (!locks) {
      setStatus("owner");
      return Promise.resolve();
    }
    if (status === "owner") return Promise.resolve();
    if (takingOver) return takingOver;
    takingOver = (async () => {
      stopped = false;
      setStatus("taking-over");
      post("takeover-request");
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TAKEOVER_TIMEOUT_MS);
      let got = await acquire("queued", controller.signal);
      clearTimeout(timer);
      if (!got) {
        console.warn(`[mls] the tab with chat didn't hand it over within ${TAKEOVER_TIMEOUT_MS / 1000}s; taking it`);
        got = await acquire("steal");
      }
      if (!got) {
        setStatus("elsewhere");
        startPolling();
      }
    })().finally(() => {
      takingOver = null;
    });
    return takingOver;
  };

  const ensure = async ({ takeOver: wantsTakeOver = false } = {}): Promise<ChatOwnership> => {
    if (!locks) {
      setStatus("owner");
      return status;
    }
    if (status === "owner") return status;
    if (status === "off") setStatus("acquiring");
    if (!acquiring) {
      acquiring = acquire("ifAvailable").finally(() => {
        acquiring = null;
      });
    }
    const got = await acquiring;
    // Read through currentStatus(): the lock callbacks change `status` while this awaits.
    if (!got && currentStatus() !== "owner" && currentStatus() !== "taking-over") {
      setStatus("elsewhere");
      startPolling();
    }
    if (wantsTakeOver && currentStatus() !== "owner") await takeOver();
    return currentStatus();
  };

  const lockHeldElsewhere = async (): Promise<boolean> => {
    try {
      const snapshot = await locks?.query?.();
      if (!snapshot?.held) return true;
      return snapshot.held.some((lock) => lock.name === name);
    } catch {
      return true;
    }
  };

  const stop = () => {
    stopPolling();
    if (status === "owner") {
      const release = releaseHeld;
      releaseHeld = null;
      release?.();
      post("owner-gone");
    }
    if (channel) {
      channel.onmessage = null;
      channel.close();
    }
    setStatus("off");
  };

  const prepareForLogout = async () => {
    stopped = true;
    stopPolling();
    if (status === "owner") {
      await handOver();
    } else if (locks && (await lockHeldElsewhere())) {
      const released = new Promise<void>((resolve) => releasedWaiters.push(resolve));
      post("logout");
      await Promise.race([released, new Promise<void>((resolve) => setTimeout(resolve, LOGOUT_WAIT_MS))]);
    }
    post("logout");
    stop();
  };

  if (channel) {
    channel.onmessage = (event) => {
      const message = event.data as Partial<TabMessage> | null;
      if (!message || message.from === tabId) return;
      switch (message.type) {
        case "takeover-request":
          void handOver();
          break;
        case "owner-gone":
          // Queued, not ifAvailable: the message can arrive before the browser has actually
          // freed the closing tab's lock.
          if (status === "elsewhere" && !stopped) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), CLAIM_AFTER_OWNER_GONE_MS);
            void acquire("queued", controller.signal).finally(() => clearTimeout(timer));
          }
          break;
        case "logout":
          stopped = true;
          stopPolling();
          if (status === "owner") void handOver().then(() => post("released"));
          break;
        case "released":
          releasedWaiters.splice(0).forEach((resolve) => resolve());
          break;
      }
    };
  }

  return { npub, status: () => status, ensure, takeOver, prepareForLogout, stop };
}

let current: ChatTabLock | null = null;
let warnedNoLocks = false;

function browserLocks(): LockManagerLike | null {
  if (typeof navigator === "undefined" || !("locks" in navigator) || !navigator.locks) return null;
  return navigator.locks as unknown as LockManagerLike;
}

function browserChannel(channelName: string): ChannelLike | null {
  return typeof BroadcastChannel === "function" ? (new BroadcastChannel(channelName) as unknown as ChannelLike) : null;
}

function onPageHide() {
  current?.stop();
  current = null;
}

function lockFor(npub: string): ChatTabLock {
  if (current?.npub === npub) return current;
  current?.stop();
  const locks = browserLocks();
  if (!locks && !warnedNoLocks) {
    warnedNoLocks = true;
    console.warn("[mls] this browser has no Web Locks, so chat can't be limited to one tab");
  }
  current = createChatTabLock({
    npub,
    locks,
    createChannel: browserChannel,
    // Dynamic import: anything that only needs to know where chat runs shouldn't pull in the
    // engine module and its relay code.
    onRelease: async (mode) => {
      const { releaseSharedMlsEngine } = await import("../Utils/mlsEngineShared");
      await releaseSharedMlsEngine({ abandon: mode === "lost" });
    },
    onStatus: (status) => useChatOwnership.setState({ status }),
  });
  if (typeof window !== "undefined") {
    window.removeEventListener("pagehide", onPageHide);
    window.addEventListener("pagehide", onPageHide);
  }
  return current;
}

/** Starts the lock for this account if needed. Sets the status synchronously before any await. */
export function ensureChatOwnership(npub: string, options: { takeOver?: boolean } = {}): Promise<ChatOwnership> {
  return lockFor(npub).ensure(options);
}

/** "Use it here": moves chat to this tab. */
export function takeOverChat(): Promise<void> {
  return current ? current.takeOver() : Promise.resolve();
}

/** Logout: the tab with chat saves and stops before the keys are cleared, and no tab reclaims it. */
export async function prepareChatForLogout(): Promise<void> {
  const lock = current;
  current = null;
  if (lock) await lock.prepareForLogout();
}
