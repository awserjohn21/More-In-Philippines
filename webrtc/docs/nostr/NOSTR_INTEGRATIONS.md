# Nostr integrations

> **Update:** The "Messaging protocol" section below describing NIP-04 encrypted DMs for calendar
> chat is **stale** — `calendar.tsx` now has an explicit comment marking this replaced:
> "chat (encrypted WebSocket, Postgres-backed; replaces Nostr NIP-04 DMs)". `fetchHistoricalDMs`,
> `subscribeToNip04DMs`, and `sendNip04DM` no longer exist anywhere in the codebase. Calendar chat
> now goes through the same shared `useChat()` hook (`src/hooks/useChat.ts`) used elsewhere,
> transport-configurable via `VITE_CHAT_TRANSPORT` (see CLAUDE.md's chat sections). The rest of
> this doc (store/persistence/publishing, Nostr-sourced calendar events) was verified still
> accurate against current code.

Concise reference for how Nostr is used in this project: store/persistence/publishing, and Nostr-sourced calendar events merged into the UI. (This doc previously also covered NIP-04 DM chat for calendar messaging — see the update note above for why that section was removed.)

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

## Messaging — calendar.tsx (no longer Nostr-based)
Calendar chat in `src/components/Client/Calendar/calendar.tsx` used to go over NIP-04 encrypted
DMs; it now goes through the shared `useChat(lawyerNpub, peerUserId)` hook (`src/hooks/useChat.ts`),
the same encrypted-WebSocket, Postgres-backed chat used elsewhere in the app. Nostr is no longer
involved in this messaging path — see `useChat.ts` and CLAUDE.md's chat sections for the current
architecture instead of this doc.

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
- MoreInLaw - Online treats a Nostr calendar event as an `UnavailableSlot`-like object with at least `start_time` and `end_time` ISO strings.
- `fetchLawyerNostrCalendarEvents` should:
  - Query relays for events authored by the lawyer's pubkey (or tagged for the lawyer).
  - Parse event content into `{ start_time, end_time, ... }` entries matching the backend slot shape.
  - Return an array of `UnavailableSlot` that can be merged with API results.


## Typical user flows (summary)
- App load: `NostrStates` initializes `relays` and `servers` from `localStorage` (relays fallback to defaults).
- Add/remove relay or server: updates store + `localStorage` and publishes the new list (NIP-07 or manual signer path).
- Messaging: no longer Nostr-based — calendar chat goes through the shared `useChat()` hook (encrypted WebSocket, Postgres-backed); see the note under "Messaging" above.
- Calendar: when fetching unavailable slots, the app combines backend API slots with Nostr events fetched from configured relays; these combined slots drive the calendar availability UI.

---

## Dummy Accounts Used in Testing and Demonstration

### Saul Goodman
- **npub:** `npub1q4eg9xkd2mck5wkk90dhwrmw0pqxd503rtqhdak4z9ejjr74sgnsksx0f9`
- **nsec:** `nsec18yf9p8unzkmyr7lwrc0ra0l8gs0lgz26dult5zljhhxhllh5x46svvmlru`

### Phoenix Wright
- **npub:** `npub1rhpuxj3k4ca44xp8v5sr6fdar7rf833n7leug5770yk6kf9xellqds3zdv`
- **nsec:** `nsec1srhfhnazvcsd4x3fyn4gczrn022dj07xuzs8n6a0vtrus0pug58sjlyl0t`

### Miles Edgeworth
- **npub:** `npub18ck0u2alggwhmjsx3a9q92g3xcldek676y9cs7654gwpjqg0fuussee7v3`
- **nsec:** `nsec1ez94rdd2lugzq9gktfvdt262lndguts5kckf54zw5rtak9363r5qkexduj`

### Harvey Specter
- **npub:** `npub1j7shqe3r77rztj042khljustd9gh9nl5nufatrqnyylw9074n2gs6jvudd`
- **nsec:** `nsec1k96ecx90f0v5x4y65zvh7n6ltyhtct9zpw4a85uvf3uppn0rmxzs0z8eud`

---

This file reflects runtime patterns in `src/components/States/NostrStates.tsx` and `src/components/Client/Calendar/calendar.tsx`.