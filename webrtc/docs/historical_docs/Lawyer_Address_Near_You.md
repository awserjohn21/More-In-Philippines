# Plan: Write Lawyer_Address_Near_You.md

## Target file
`~/Documents/development/MIL-Online/Lawyer_Address_Near_You.md`

The user opened this file in the IDE. Write the full document content below to that file.

---

## Document content

```markdown
# Available Lawyers Page — Improvements

## What you need running before you start
- Backend: `cd webrtc/src-rust && cargo run` — keep this terminal visible so you see `[GEOCODE]` logs
- Frontend: `cd webrtc && npm run dev` — app at `https://localhost:5173` (or whatever Vite prints)
- Two browser windows or profiles: one for the lawyer, one for the client

---

## Part A — Set the lawyer's address (do this ONCE)

**Step 1 — Log in as the lawyer**
1. Open browser window #1
2. Go to the app URL
3. Log in with the lawyer account credentials

**Step 2 — Navigate to Profile Settings → Account**
1. After login, look for the profile/settings menu (usually top-right avatar or settings icon)
2. Click **Profile Settings** → **Account** tab

**Step 3 — Enter the address**
1. Find the **Address** field
2. Type: `Ayala Avenue, Makati City, Metro Manila, Philippines`
3. Leave all other fields as-is (don't clear name/bio)
4. Click **Save** (or **Update Profile**)

**Step 4 — Confirm the backend geocoded it**
Switch to the terminal running `cargo run`. You should see within 1–3 seconds:
```
[GEOCODE] Request received for: Ayala Avenue, Makati City, Metro Manila, Philippines
[GEOCODE] Success: lat=14.550xxx lon=121.023xxx geohash=wdw4cxxxxx
```
If you see `[GEOCODE] Request received` but no `Success` line → Nominatim returned no result. Try a shorter address like `Makati City, Metro Manila, Philippines`.

If you see **neither line** → the backend binary is still the old one. Stop it (`Ctrl+C`) and `cargo run` again.

**Step 5 — Wait for Nostr to propagate**
The profile is published to Nostr relays. Relays can take **5–30 seconds** to sync. Do NOT skip this wait — refreshing immediately will show the old profile.

Set a timer for **15 seconds** before moving to Part B.

---

## Part B — Test as a client (the main experience)

**Step 6 — Open a fresh browser window for the client**
Use either:
- A different browser (Firefox vs Chrome)
- Or the same browser in **Incognito / Private** mode (so sessions don't mix)

**Step 7 — Set fake GPS location in DevTools (Makati)**
1. Open DevTools (`F12`)
2. Click the **⋮ (three-dot menu)** → **More tools** → **Sensors**
3. Under **Location**, select **Other…** from the dropdown
4. Set:
   - **Latitude**: `14.5547`
   - **Longitude**: `121.0244`
5. Leave this Sensors tab open — DevTools must stay open during the test

**Step 8 — Log in as a client (or browse as guest if the app allows)**
1. Go to the app URL in the client window
2. Log in as a client account
3. Navigate to **Available Lawyers** (the lawyers directory page)

**Step 9 — Grant location permission**
A browser permission prompt will appear:
- Click **Allow** (not Block)
- The blue "Detecting your location…" banner with a progress bar should appear briefly

If no prompt appears and no banner shows → DevTools Sensors wasn't set before the page loaded. Reload the page with DevTools already open and Sensors already set.

**Step 10 — Watch the Near You section load**
After the banner disappears (location settled):
1. A **"Near You"** section with a blue GPS icon should appear at the top
2. It shows **3 lawyer cards** sorted by distance from Makati
3. The Makati lawyer's card should appear **first** (or near first) with a distance chip like `6.6 km away`
4. The card should show the address: `Ayala Avenue, Makati City, Metro Manila, Philippines`

---

## What to check at each step

| What you see | What it means |
|---|---|
| `[GEOCODE] Success` in terminal | Geocoding + geohash computed correctly ✓ |
| "Profile updated!" on lawyer screen | Nostr kind-0 event published ✓ |
| "Detecting your location…" banner on lawyers page | GPS/location started correctly ✓ |
| `±Xm accuracy` chip appears | Location settled ✓ |
| "Near You" section visible | clientGeohash computed, lawyers have geohash ✓ |
| Makati lawyer has `X.X km away` chip | Distance calculated correctly ✓ |
| Lawyer card shows address text | `meta.address` parsed from Nostr kind-0 ✓ |

---

## If the lawyer doesn't appear in Near You

**Check 1 — Did the relay propagate?**
Wait another 30 seconds and hard-refresh the lawyers page (`Ctrl+Shift+R`). Nostr relays can be slow.

**Check 2 — Is the lawyer in the database?**
The lawyers page only shows npubs that appear in `GET /lawyers` (the backend's approved lawyer list). If the test lawyer account isn't marked `is_lawyer = true` in the DB, they won't appear at all.

**Check 3 — Does the lawyer have a geohash?**
Only lawyers with a `geohash` field in their Nostr kind-0 profile appear in Near You. If the backend `[GEOCODE] Success` log didn't print, the geohash wasn't computed and the profile was published without it.

**Check 4 — Location filter**
If a filter (Country/Region/City) is active on the lawyers page, it overrides the full list. Click the **×** on the filter chip to clear it, then Near You should show.

---

## Quick reset if something goes wrong
1. Go back to the lawyer account → Profile Settings → Account
2. Clear the address field, Save (publishes kind-0 with no address)
3. Re-enter the address, Save again
4. Wait 15 seconds
5. Hard-refresh the client lawyers page
```