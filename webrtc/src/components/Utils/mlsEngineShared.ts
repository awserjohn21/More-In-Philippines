/**
 * A single shared MLS engine per logged-in user (AD-65 M2 phase 4), instead of
 * one throwaway engine per `MlsChatSocket` (one per conversation). `MDK` is
 * designed to hold many groups in one instance, so every open conversation
 * should reuse the same engine — this also means the user's key package only
 * needs publishing once per session, not once per conversation opened, which
 * is most of why stale key-package debris accumulates on relays so fast.
 *
 * Deliberately module-level (not a class/context): this app only ever has one
 * logged-in identity active at a time, and every `MlsChatSocket` instance
 * already imports plain functions from sibling `Utils/*` modules the same way.
 */
import { createEngine, type MlsSession } from "./mlsEngine";
import { publishKeyPackage } from "./mlsTransport";

interface SharedEngine {
  nsec: string;
  sessionPromise: Promise<MlsSession>;
  keyPackagePublishPromise: Promise<void> | null;
}

let shared: SharedEngine | null = null;

/**
 * Get (or create) this session's shared MLS engine. Concurrent callers for
 * the same `nsec` all await the same in-flight creation — the wasm is only
 * instantiated once. If creation fails, the failure is not cached: the next
 * call starts a fresh attempt (mirrors `MlsChatSocket.setup()`'s own
 * "no permanent give-up" retry philosophy).
 */
export async function getSharedMlsSession(nsec: string): Promise<MlsSession> {
  if (shared && shared.nsec !== nsec) {
    // Different identity (e.g. re-login as someone else) — start fresh.
    shared = null;
  }
  if (!shared) {
    const entry: SharedEngine = {
      nsec,
      sessionPromise: undefined as unknown as Promise<MlsSession>,
      keyPackagePublishPromise: null,
    };
    entry.sessionPromise = createEngine(nsec).catch((e) => {
      if (shared === entry) {
        shared = null; // allow the next call to retry instead of caching the failure
      }
      throw e;
    });
    shared = entry;
  }
  return shared.sessionPromise;
}

/**
 * Publish this user's own key package at most once per shared engine
 * lifetime, no matter how many `MlsChatSocket`s call this (one per open
 * conversation). Concurrent/subsequent callers await the same publish rather
 * than each firing their own. Returns whether the (shared) publish was
 * ultimately accepted by at least one relay; a rejection is not cached, so a
 * later call (e.g. a newly opened conversation with different relays) can
 * retry it.
 */
export async function ensureOwnKeyPackagePublished(nsec: string, relays: string[]): Promise<boolean> {
  const session = await getSharedMlsSession(nsec);
  const entry = shared;
  if (!entry) {
    return false;
  }
  if (!entry.keyPackagePublishPromise) {
    entry.keyPackagePublishPromise = publishKeyPackage(session, relays).then((accepted) => {
      if (!accepted) {
        if (shared === entry) {
          entry.keyPackagePublishPromise = null; // allow a later retry
        }
        throw new Error("key package rejected by all relays");
      }
    });
  }
  try {
    await entry.keyPackagePublishPromise;
    return true;
  } catch {
    return false;
  }
}

/** Drop the shared engine (e.g. on logout) so the next login starts clean. */
export function resetSharedMlsEngine(): void {
  shared = null;
}
