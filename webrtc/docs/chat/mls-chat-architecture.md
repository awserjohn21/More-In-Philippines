# Marmot/MLS Web Chat: Architecture, Implementation, Security

End-to-end encrypted 1:1 chat between a client and a lawyer, built on MLS
(Messaging Layer Security) over Nostr relays. Message history survives a
browser reload.

## 1. Architecture

```mermaid
flowchart LR
    subgraph Client["Client (browser)"]
        CE["MLS engine (wasm, Rust)"]
        CI[("IndexedDB")]
        CE --- CI
    end

    subgraph Lawyer["Lawyer (browser)"]
        LE["MLS engine (wasm, Rust)"]
        LI[("IndexedDB")]
        LE --- LI
    end

    CE <-->|"encrypted bytes only"| R["Nostr relays<br/>relay.damus.io, nos.lol, etc."]
    R <--> LE
```

- **MLS does all the cryptography.** Every message is end-to-end encrypted.
  Only the two participants' browsers can decrypt it.
- **Nostr relays are dumb pipes.** They store and forward encrypted blobs.
  They never see plaintext.
- **The backend never sees message content.** Not plaintext, not ciphertext.
  That's why it's not in the diagram above. It only tracks that two accounts
  have a conversation, never what was said. Proof in the table below.
- **One MLS engine per logged-in user**, not one per conversation. It holds
  every conversation that user is part of.
- **Persistence** means the engine's full state (groups, keys, decrypted
  messages) is saved to "IndexedDB", per user. IndexedDB is a small database
  built into every browser, for storing data on the user's own device. Not a
  server, not the cloud, just a file on that computer, tied to this one
  website. A reload rebuilds the engine from that saved copy instead of
  starting empty.

  Where to find it, for real, in the browser's own dev tools:

  ```text
  Browser DevTools
  └── Application tab (Chrome/Edge)  or  Storage tab (Firefox)
      └── IndexedDB
          └── https://<our-site-origin>
              └── mls-cache-v1-<npub>      <- one per logged-in user
                  └── snapshot (object store)
                      └── "current"  <- the one saved row, overwritten each time
  ```

## 2. Implementation

What does what, and the one line to grep for it:

| Concern | File | Key line |
| --- | --- | --- |
| Real MLS state lives here | `mls-wasm/src/lib.rs` | `mdk: MDK<MdkMemoryStorage>` |
| Snapshot export/import | `mls-wasm/src/storage/persist.rs` | `pub(crate) fn export_snapshot_bytes(storage: &MdkMemoryStorage)` |
| JS engine API, restores from snapshot | `src/components/Utils/mlsEngine.ts` | `createEngine(secretKey: string, snapshotHex?: string)` |
| One engine per session | `src/components/Utils/mlsEngineShared.ts` | `getSharedMlsSession(nsec: string)` |
| Relay I/O only, no own relay list | `src/components/Utils/mlsTransport.ts` | `openInbox(session, ownPubkeyHex, ownSecretKey, relays, handlers, pool)` |
| Handshake + history replay | `src/components/Utils/mlsChatSocket.ts` | `private async loadHistory(groupId: string)` |
| IndexedDB snapshot cache | `src/components/Utils/mlsStateCache.ts` | `putCachedMlsSnapshot(npub: string, snapshotHex: string)` |
| Backend: pairing only, zero content | `src-rust/src/components/api/chat.rs` | `INSERT INTO conversations (user_a_id, user_b_id)` |

That SQL line is the proof: two integer user ids, no message column. Nothing
said in a chat is ever written there.

**Reload, step by step:**

1. Page loads. `mlsEngineShared.ts` loads the last saved snapshot from
   IndexedDB and rebuilds the engine, instead of starting empty.
2. Opening a chat checks: is there already a group with this person? If yes,
   skip the handshake.
3. Fetch that group's full decrypted history from the engine and hand it to
   the UI. This is why old messages reappear instead of an empty chat.
4. Reconnect to the group's live message feed on the relays.
5. Every state change (sent, received, joined a group) re-saves the snapshot,
   so the next reload is just as complete.

## 3. Security

**Protected:**

- End-to-end encryption. Nothing outside the two browsers can read a message.
- Forward secrecy, via a "ratchet". A ratchet is a mechanical tool that only
  turns one way and can't go back. MLS uses the same idea for keys: every
  message moves the encryption key one step forward, and the old key is
  thrown away and can't be recovered from the new one. So if a key leaks
  today, yesterday's messages stay safe. It only protects the past, not the
  future: if an attacker steals today's key, they can still read messages
  from this point forward until the next key rotation.
- No message content in the backend database, by design.

**Not hardened yet (known gaps):**

- The IndexedDB snapshot stores real MLS private key material in plaintext.
  Local access to the browser's storage, or malware, could read it. No
  encryption at rest yet.
- No multi-device or multi-tab support for one account.
- Old key packages and invites pile up forever on public relays (Nostr has no
  delete). Filtered by age on the client, not actually removed.
