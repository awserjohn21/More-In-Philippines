# Available Lawyers Page — Improvements

## Background

### What is geolocation?

Geolocation is the process of determining the real-world geographic position of a device.
In web browsers, the [Geolocation API](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation_API)
exposes this via `navigator.geolocation`. It uses GPS (on mobile), WiFi triangulation, or cell tower
signals depending on the available hardware. The browser prompts the user for permission before
revealing any location data.

### What is a geohash?

A geohash is a short alphanumeric string that encodes a geographic bounding box.
For example, `wdw4cc` covers a ~1.2 km × 0.6 km rectangle over Makati.
Longer geohashes describe smaller, more precise areas — precision 8 (`wdw4ccx7`) covers ~38 m × 19 m.

Geohashes are used instead of raw coordinates because:

- They can be compared and sorted as strings, which simplifies proximity queries.
- Nearby places tend to share a common prefix (with some edge cases at cell boundaries).
- They are safe to store and display without exposing exact coordinates.

### Why did we need AWS Location Service before?

Lawyers enter their office address as text (e.g., "Ayala Avenue, Makati City, Metro Manila, Philippines").
The Near You feature requires knowing each lawyer's geographic location as a geohash so distances can be
computed. Converting a text address into coordinates is called **geocoding** — it requires a geocoding API.

AWS Location Service was the original provider: the Rust backend called it when a lawyer saved their profile,
received lat/lon, computed a geohash, and stored both fields in the lawyer's Nostr kind-0 event. The client
side never needed to call AWS — it only read the geohash already embedded in the Nostr profile.

### What was our alternative to AWS?

[Nominatim](https://nominatim.openstreetmap.org), the geocoding service backed by OpenStreetMap data.
It is free, requires no API key, and returns the same structured address data (country, region, city,
coordinates). The backend now calls `https://nominatim.openstreetmap.org/search` with a `User-Agent`
header identifying the application, which Nominatim's terms of service require.

### Connecting the dots — browser Geolocation API vs. geocoding API

These answer two completely different questions:

| Question | Answered by | Where it runs |
| --- | --- | --- |
| Where is the **client** right now? | Browser Geolocation API (`watchPosition`) | Frontend — `lawyers.tsx` |
| Where is **this lawyer's text address**? | Geocoding API (Nominatim / formerly AWS) | Backend — `aws.rs` |

The Near You feature requires both answers. `watchPosition` tells us where the person viewing the page
is; Nominatim tells us where each lawyer is. Both results are expressed as geohashes, and the Haversine
distance between the two determines which lawyers appear in the Near You section.

**Why we switched from `getCurrentPosition` to `watchPosition`**

`getCurrentPosition` fires once and returns whatever fix the device has at that moment. On first load —
especially indoors — that fix is often coarse (200–500 m). `watchPosition` keeps the GPS session alive
and delivers updated fixes as accuracy improves. The component stops as soon as accuracy reaches ≤50 m,
or falls back to the best fix after a 12-second outer timeout. This change is independent of the
geocoding change — it only affects how the client's own position is determined.

---

## Problem

The Available Lawyers page had three compounding issues that prevented the "Near You" feature from working end-to-end.

### 1. Geocoding was broken (AWS Location Service credentials expired)

When a lawyer saved their address in Profile Settings, the backend called AWS Location Service to convert the address to coordinates and a geohash. The AWS credentials had been deactivated, returning a `403 UnrecognizedClientException`. The frontend showed "Profile updated!" (the Nostr publish succeeded), but the kind-0 event was published without `geohash` or `address` fields — making that lawyer invisible to the Near You section on the client side.

### 2. Relay URL trailing-slash mismatch

Publishing relays used `wss://nos.lol/` and `wss://nostr.wine/` (with trailing slashes). The lawyers page read profiles from `wss://nos.lol` and `wss://nostr.wine` (no trailing slash). Nostr relay connections treat these as different endpoints — the published event never appeared on the relay the page was reading from. Additionally, `wss://relay.primal.net` was missing from the reading relay list entirely even though it was in the publishing list.

### 3. Geolocation TIMEOUT race condition

The `watchPosition` error handler treated a TIMEOUT error (code 3) identically to POSITION_UNAVAILABLE (code 2). If the browser fired a TIMEOUT error after already delivering one or more coarse GPS fixes, those fixes were silently discarded — the partial geohash in `bestGeohash` was thrown away and location status was set to `"unavailable"`, preventing the Near You section from rendering even when a usable fix existed.

---

## Product

The Available Lawyers page (`webrtc/src/components/Client/Lawyers/lawyers.tsx`) is the public-facing directory for clients to find and book verified lawyers on MoreInLaw - Online.

**Core features:**

- **Full directory** — Fetches approved lawyer npubs from `GET /lawyers`, then enriches each entry with Nostr kind-0 metadata (name, picture, bio, address, geohash) via `SimplePool.subscribeMany`.
- **Skeleton loading** — Cards are held in skeleton state until Nostr profiles resolve (`oneose`) or a 6-second timeout, preventing raw npub strings from flashing to users.
- **Location filter** — Country → Region → City cascading dropdowns, derived entirely from real lawyer label data. No geocode API call is made on the client side.
- **Near You section** — When a client grants location access, the 3 geographically closest lawyers (by Haversine distance between geohashes) appear in a dedicated section above the full directory.
- **Privacy-preserving geolocation** — Raw GPS coordinates never leave the `watchPosition` callback scope. Only a geohash (precision 8, ~38 m × 19 m cell) is stored in React state. No coordinates are logged, transmitted, or stored on any server.

---

## Solution

### 1. Replaced AWS Location Service with Nominatim (OpenStreetMap)

**File:** `webrtc/src-rust/src/components/api/aws.rs`

The `get_geocode_address` handler was rewritten to call the Nominatim public API (`https://nominatim.openstreetmap.org/search`). Nominatim is free and requires no API credentials.

A `region` fallback field was added to the `NominatimAddress` struct — Nominatim maps Philippine province/region data inconsistently between `state` and `region` depending on the locality:

```rust
#[derive(serde::Deserialize)]
struct NominatimAddress {
    state:         Option<String>,
    region:        Option<String>, // PH: sometimes used instead of state
    // ...
}

// region mapped as: state OR region fallback
region: addr.state.clone().or_else(|| addr.region.clone()),
```

Diagnostic logging was added to confirm geocoding from the terminal:

```
[GEOCODE] Request received for: Ayala Avenue, Makati City, Metro Manila, Philippines
[GEOCODE] Success: lat=14.550xxx lon=121.023xxx geohash=wdw4cxxxxx
```

`aws-sdk-location = "1.97.0"` was removed from `Cargo.toml`. AWS S3 (`aws-sdk-s3`, `aws-config`) is kept — it is still used for document, selfie, and profile image uploads.

### 2. Fixed relay URL trailing-slash mismatch

**Files:** `webrtc/src/components/Utils/NostrUtilsExt.ts`, `webrtc/src/components/Utils/NostrUtilsMan.ts`

| Before | After |
| --- | --- |
| `"wss://nos.lol/"` | `"wss://nos.lol"` |
| `"wss://nostr.wine/"` | `"wss://nostr.wine"` |

**File:** `webrtc/src/components/Client/Lawyers/lawyers.tsx`

Added `"wss://relay.primal.net"` to the reading relay list, bringing it to 10 relays total and matching the publishing relay list.

### 3. Fixed TIMEOUT error race condition in geolocation

**File:** `webrtc/src/components/Client/Lawyers/lawyers.tsx`

```typescript
// BEFORE — TIMEOUT discarded bestGeohash
(err) => {
  clearTimeout(timeout);
  if (!settled) {
    settled = true;
    setLocationStatus(err.code === 1 ? "denied" : "unavailable");
  }
}

// AFTER — TIMEOUT salvages bestGeohash when available
(err) => {
  clearTimeout(timeout);
  if (!settled) {
    if (err.code === 3 /* TIMEOUT */ && bestGeohash) {
      finish(bestGeohash, bestAccuracy);
    } else {
      settled = true;
      setLocationStatus(err.code === 1 ? "denied" : "unavailable");
    }
  }
}
```

The `watchPosition` `timeout` option is set to `30000` ms so the browser keeps trying. The component's own 12-second outer `setTimeout` applies the aggressive cutoff and uses the best partial fix accumulated so far.

### 4. Banner copy update

| Before | After |
| --- | --- |
| "Only an approximate area code is used…" | "Only a location area hash is used — your exact coordinates are never stored or transmitted." |

---

## Before and After

### Available Lawyers page

| Aspect | Before | After |
| --- | --- | --- |
| Geocoding backend | AWS Location Service (credentials deactivated) | Nominatim / OpenStreetMap (free, no credentials) |
| Lawyer address persistence | Geocoding failed silently; `address` and `geohash` missing from kind-0 event | Geocoding succeeds; both fields published to Nostr relays |
| Relay URL consistency | Publishing used trailing-slash URLs; reading used bare URLs — mismatch | Normalized — no trailing slash across all relay lists |
| Reading relay list | 9 relays, missing `relay.primal.net` | 10 relays including `relay.primal.net` |
| Geolocation TIMEOUT handling | Discarded `bestGeohash`; set status to `"unavailable"` | Uses `bestGeohash` if available; falls to `"unavailable"` only when no fix exists |
| Location banner copy | "approximate area code" | "location area hash" |
| Unit test coverage | None | 7 geolocation tests + 6 Near You tests + 17-lawyer Metro Manila fixture |

### Geocoding endpoint

| Aspect | Before | After |
| --- | --- | --- |
| Provider | AWS Location Service | Nominatim (OpenStreetMap) |
| Credentials | AWS IAM key (expired) | None required |
| Philippines region field | `state` only | `state` with `region` fallback |
| Terminal logging | None | `[GEOCODE] Request received` + `[GEOCODE] Success` |
| Cargo dependency | `aws-sdk-location = "1.97.0"` | Removed |

---

## Unit Tests Added

### Running the tests

From the `webrtc/` directory:

```bash
# All lawyers-related tests (geolocation + Near You)
npx jest --testPathPattern="lawyers" --watchAll=false

# Geolocation tests only
npx jest --testPathPattern="lawyers.geolocation" --watchAll=false

# Near You tests only
npx jest --testPathPattern="lawyers.near-you" --watchAll=false
```

### `webrtc/src/__tests__/lawyers/lawyers.geolocation.test.tsx` — 7 tests

| # | Test | What it verifies |
| --- | --- | --- |
| 1 | GPS warmup | Coarse fix (>50 m) does not settle; precise fix (≤50 m) settles and calls `clearWatch` |
| 2 | 12 s outer timeout | `setTimeout` commits the best partial fix before cutoff |
| 3 | TIMEOUT + partial fix | `err.code === 3` with a prior fix calls `finish()`, not `"unavailable"` |
| 4 | TIMEOUT + no fix | `err.code === 3` with no prior fix falls to `"unavailable"` |
| 5 | PERMISSION_DENIED | `err.code === 1` shows the denied warning banner |
| 6 | Unmount cleanup | `clearWatch` called on unmount; late success callback does not throw |
| 7 | No geolocation API | `navigator.geolocation` undefined — "Detecting…" banner never appears |

### `webrtc/src/__tests__/lawyers/lawyers.near-you.test.tsx` — 6 tests

| # | Test | What it verifies |
| --- | --- | --- |
| 1 | 3 lawyer cards | Near You section renders exactly 3 Book Appointment buttons |
| 2 | Correct order | Top 3 are City of Manila, San Juan, Caloocan (by distance from Rizal Park anchor) |
| 3 | Distance chips sorted | Chips in Near You section are non-decreasing |
| 4 | Denied — no Near You | `PERMISSION_DENIED` hides the section, shows denied banner |
| 5 | Full directory | All 17 Metro Manila lawyers appear in the document |
| 6 | Location filter | Country → Region → City narrows to 1 lawyer; chip shows `"1 lawyer in Makati"` |

### `webrtc/src/test/fixtures/metroManila.ts`

17-entry fixture covering all Metro Manila cities/municipalities. Geohashes computed with the real `ngeohash` library at precision 8 (~38 m × 19 m cell). Client anchor: Rizal Park, Manila (14.5995, 120.9842). Nearest 3 from that anchor: City of Manila (0.0 km), San Juan (~5.5 km), Caloocan (~5.8 km).
