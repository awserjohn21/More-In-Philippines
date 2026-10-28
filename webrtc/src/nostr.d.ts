/**
 * NIP-07 browser-extension signer (nos2x, Alby, …), injected onto `window` at
 * runtime by the extension rather than by this app.
 *
 * Declared here because it was used in three modules without ever being typed,
 * which accounted for 10 of the project's 15 standing `tsc -b` errors. No global
 * `declare` block is needed: a .d.ts with no top-level import/export is already
 * a global script, so `interface Window` merges into the built-in one.
 *
 * `nostr` is optional on purpose — the extension may simply not be installed,
 * and every call site already guards on that before using it.
 */

interface Nip07SignedEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

/** What callers hand to `signEvent` — the extension fills in id/pubkey/sig.
 *  Deliberately permissive: extensions accept (and may normalise) partial
 *  templates, so over-tightening this would reject valid call sites. */
interface Nip07EventTemplate {
  kind: number;
  created_at?: number;
  tags?: string[][];
  content: string;
  pubkey?: string;
}

interface Nip07Provider {
  getPublicKey(): Promise<string>;
  signEvent(event: Nip07EventTemplate): Promise<Nip07SignedEvent>;
  getRelays?(): Promise<Record<string, { read: boolean; write: boolean }>>;
  nip04?: {
    encrypt(pubkey: string, plaintext: string): Promise<string>;
    decrypt(pubkey: string, ciphertext: string): Promise<string>;
  };
  /** Optional in NIP-07; encrypted chat needs it (older extensions lack it). */
  nip44?: {
    encrypt(pubkey: string, plaintext: string): Promise<string>;
    decrypt(pubkey: string, ciphertext: string): Promise<string>;
  };
}

interface Window {
  nostr?: Nip07Provider;
}
