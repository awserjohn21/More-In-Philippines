# Nostr integrations

Concise reference for how Nostr is used in this project: store/persistence/publishing, NIP-04 encrypted direct messages (DMs) for calendar chat, and Nostr-sourced calendar events merged into the UI.

## Store overview
- Store: `useNostrState` (Zustand) — centralizes: `pubkey`, `relays`, `servers`, `serverType` and actions to update them.
- Actions: `setPubkey`, `setRelays`, `setServers`, `setServerType`, `addRelay`, `removeRelay`, `addServer`, `removeServer`.

## LocalStorage keys
- `relays` — JSON array of relay URLs. If missing/invalid, defaults to `DEFAULT_RELAYS` in `NostrStates.tsx`.
- `servers` — JSON array of media/server URLs.
- `serverType` — string (e.g. `s3`).
- `accountInfo` — used for signing/publishing and messaging; expected fields include `signerType` and `nsec` (if manual signer).

## Publish behaviour (relays/servers)
When relays or servers are added/removed the store:
1. Updates in-memory state and writes the new array to `localStorage`.
2. Reads `accountInfo` from `localStorage`.
3. If `accountInfo.signerType === 'nip-07'` → calls `publishRelayListExt` / `publishServerListExt` (NIP-07 browser signer flow).
4. Otherwise → dynamically imports `../Utils/NostrUtilsMan` and calls `publishRelayList` / `publishServerList` using `accountInfo.nsec` (manual signing).

## Messaging protocol (NIP-04 encrypted DMs) — calendar.tsx
This project uses NIP-04 (encrypted direct messages) for user-to-lawyer chat in `src/components/Client/Calendar/calendar.tsx`.

Key points:
- Sender identity: the user's private key (`nsec`) is read from `localStorage.accountInfo.nsec` and used to encrypt/sign NIP-04 messages when the app follows the manual-signer flow.
- Recipient identity: the lawyer's `npub` (present in API results or `lawyerNpub`) is decoded with `nip19.decode` to obtain the lawyer's public key used for DM routing.
- Functions used (patterns shown in `calendar.tsx`):
  - `fetchHistoricalDMs({ relays, userNsec, lawyerNpub, limit })` — fetch past encrypted DMs between user and lawyer and decrypt using `userNsec`.
  - `subscribeToNip04DMs({ relays, userNsec, onMessage })` — subscribe to new encrypted DM events for the active lawyer and call `onMessage` for each decrypted message.
  - `sendNip04DM({ relays, senderNsec, recipientNpub, message })` — encrypt and publish an encrypted DM to the relays.
- Lifecycle and guards:
  - Subscriptions start only when chat is open and `lawyerNpub` is set.
  - Subscriptions are unsubscribed on chat close, lawyer switch, or component unmount.
  - The code checks for `userNsec` and `lawyerNpub` and aborts visible flows if missing.
- Usage examples:
  - Sending notifications after Lightning or on-chain payment: the app composes a message (including forwarding txid when available) and calls `sendNip04DM`.
  - Real-time chat: incoming messages are reconciled with local state and duplicates are ignored.

## Calendar events from Nostr — calendar.tsx
The calendar UI integrates availability/unavailable slots from two sources: the backend API and Nostr events produced by lawyers. `calendar.tsx` shows how these are fetched and merged.

Behavior summary:
- Nostr fetch call: `fetchLawyerNostrCalendarEvents({ relays, lawyerPublicKey, lawyerId })` is called during `fetchUnavailableSlots()`.
  - `lawyerPublicKey` is taken from the API payload (e.g. `apiSlots.npub?.npub`) and passed to the Nostr fetcher.
  - The function is expected to query the provided relays for events authored by the lawyer's pubkey that encode calendar availability/unavailability (application-specific event format).
- Merge logic: results from the API (`apiSlots.slots`) and the Nostr-sourced `nostrSlots` are concatenated and stored in component state: `setUnavailableSlots([...apiSlots.slots, ...nostrSlots])`.
- Effect on UI:
  - `getAvailableSlotsForDate(date)` and `isDayCompletelyUnavailable(date)` operate over the combined `unavailableSlots` array.
  - Nostr events therefore directly affect which time slots appear available on the calendar and the daily availability indicator.

Event format and parsing (implementation notes):
- Autodrafter treats a Nostr calendar event as an `UnavailableSlot`-like object with at least `start_time` and `end_time` ISO strings.
- `fetchLawyerNostrCalendarEvents` should:
  - Query relays for events authored by the lawyer's pubkey (or tagged for the lawyer).
  - Parse event content into `{ start_time, end_time, ... }` entries matching the backend slot shape.
  - Return an array of `UnavailableSlot` that can be merged with API results.


## Typical user flows (summary)
- App load: `NostrStates` initializes `relays` and `servers` from `localStorage` (relays fallback to defaults).
- Add/remove relay or server: updates store + `localStorage` and publishes the new list (NIP-07 or manual signer path).
- Messaging: when booking/chatting, the calendar code reads `accountInfo.nsec`, decodes the lawyer `npub`, fetches history, subscribes to live NIP-04 DMs, and uses `sendNip04DM` to send encrypted messages.
- Calendar: when fetching unavailable slots, the app combines backend API slots with Nostr events fetched from configured relays; these combined slots drive the calendar availability UI.

---

This file reflects runtime patterns in `src/components/States/NostrStates.tsx` and `src/components/Client/Calendar/calendar.tsx`.