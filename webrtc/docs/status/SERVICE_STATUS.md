# Service status

MoreInLaw Online has its own public status page at `/status`, in the spirit of
status.openai.com or the X developer status page, built in-house with no paid
third party. A "Status" link with a live dot sits at the bottom right of the
site footer.

## TL;DR

- **Every minute the server checks four parts:** sign-in and data, video calls,
  chat file storage, and the Nostr relays. Each check is saved as working, slow
  or down.
- **Uptime is the share of checks that were not down**, over the days shown (up
  to 90). Slow counts as working, because the part still answered.
- **A day's bar is red** when 5% or more of its checks were down (about 72
  minutes), **amber** when anything was slow or down, **green** otherwise.
- **The banner shows the worst part right now.** An incident opens by itself
  after 5 minutes down and closes on the first good check.
- **Nobody edits the page by hand.** It only reads back what the checks saved.

The arithmetic, with a worked example, is in
[How the numbers are worked out](#how-the-numbers-are-worked-out). Ticket:
[#353](https://github.com/main-dev-gh/MIL-Online/issues/353).

## In plain words

Every minute, the MoreInLaw Online server checks the four things users depend
on: its database (sign-in and data), the video call servers, the storage for
chat attachments, and the Nostr relays that carry messages. For each one it
writes down a single line: working, slow or not working, and how long the
check took. The status page only ever reads those lines back. It shows the
latest state of each part, a bar of the last 90 days, and any incident: one
opens by itself when a part has been down for five minutes, and closes when it
answers again. Nobody updates the page by hand, so it cannot drift from what the
checks actually saw.

## One minute, step by step

1. **A timer inside the backend fires**, every 60 seconds from the moment the
   server starts.
2. **It runs the four checks at the same time**, each given at most 5 seconds:
   - *API and sign-in:* asks the database `SELECT 1`.
   - *Video consultations:* asks the PeerJS server (which connects the two
     sides of a call) and the Yjs server (shared notes during a call) for any
     HTTP answer at all.
   - *Chat attachments:* looks up a test file in the messaging storage bucket.
   - *Nostr relays:* fetches each relay's public information document
     (NIP-11) over HTTPS, so no websocket is needed.
3. **Each result becomes one row** in `service_status_samples`: which part,
   up, degraded or down, how many milliseconds, and the raw error if any.
4. **Once an hour, rows older than 90 days are deleted.** Four parts checked
   every minute is 5,760 rows a day, so the table stays small.
5. **Someone opens `/status`** (or any page with the footer). Their browser
   calls `GET /api/status`, and the server runs three queries:
   - the latest row for each part from the last day;
   - for each part and each day of the last 90, how many checks were up,
     degraded and down;
   - up to 10 incidents, unresolved ones first.
6. **The server shapes the answer.** A part with no check in the last 3
   minutes (three missed checks) reads "unknown" rather than an old "up". The
   overall state is the worst known part. Raw errors are swapped for plain
   sentences before anything leaves the server.
7. **The browser draws it:** an overall banner, one row per part with its
   uptime and a bar per day, then incidents. It asks again every 60 seconds.
   A day's bar is red when 5% or more of that day's checks were down, amber
   when any were slow or down, green when all were fine, grey with no checks.

## How the numbers are worked out

### One check: working, slow or down

Every check has 5 seconds. No answer, an error, or running out of time is
**down**.

| Part | Slow (degraded) when |
|---|---|
| Sign-in and data | the database answered in more than 1 second |
| Video consultations | the slower of PeerJS and Yjs took more than 2 seconds, or Yjs (shared notes) failed while PeerJS answered. Calls still connect then. PeerJS failing is down. |
| Chat attachments | the storage answered in more than 2 seconds |
| Nostr relays | fewer than 3 in 5 relays answered (down only when none did), or the slowest one that answered took more than 2 seconds |

### Uptime percentage

```text
uptime % = (checks − down checks) ÷ checks × 100
```

- Counted for each part separately, over the days shown on the page (up to 90).
  The page recounts over only the visible days, so the figure always matches
  the bars beside it.
- Slow checks count as up: the part answered.
- The totals are added up first and divided once. It is not an average of
  daily percentages, so a quiet day with few checks cannot outweigh a full one.
- Rounded to two decimals. A part with no checks at all shows no percentage.

### Bar colour for one day

Days run midnight to midnight UTC, which is 8 am to 8 am in the Philippines.
At one check a minute a full day has 1,440 checks.

| Colour | When |
|---|---|
| Red | 5% or more of the day's checks were down: about 72 minutes or more |
| Amber | any check was down or slow, but under 5% down |
| Green | every check worked |
| Grey | no checks that day |

Hovering a bar shows that day's own uptime and the minutes slow and down.

### Worked example

One part, one day of 1,440 checks: 30 down and 10 slow.

- Day uptime = (1,440 − 30) ÷ 1,440 × 100 = **97.92%**.
- Down share = 30 ÷ 1,440 = 2.1%, under 5%, so the bar is **amber**.
- Had 80 been down: (1,440 − 80) ÷ 1,440 × 100 = 94.44%, and 80 ÷ 1,440 =
  5.6%, so the bar is **red**.
- Over 90 days where the other 89 were perfect: (129,600 − 30) ÷ 129,600 × 100
  = **99.98%** for the whole window.

### The banner

It uses each part's latest check. A check older than 3 minutes (three missed)
makes that part "unknown", which the banner ignores.

| Banner | When |
|---|---|
| Major outage | every part with a recent check is down |
| Outage: (parts) | at least one part is down |
| Degraded performance: (parts) | none down, at least one slow |
| All systems operational | every recent check worked |
| Status unknown | no part has a recent check |

### Incidents

An incident opens by itself after **5 down checks in a row** (5 minutes), so a
single failed check never posts one. It resolves on the **first check that is
not down**. An incident posted by hand is never closed by the monitor.

## Why it was built this way

- **In-house, not a paid status service.** Everything it needs already
  existed: a Postgres database and a backend that runs background workers.
  A hosted service would add a monthly cost and a second place to keep in
  step with the components.
- **Each check is the cheapest proof of life, not a full test.** `SELECT 1`
  proves the database answers; a scripted sign-in would need test accounts
  and could fail for reasons of its own. The trade-off: "up" means the part
  answers, not that every feature in it works.
- **Raw rows, summed when read.** Daily uptime is computed from the samples
  each time the page loads, so there is no second "daily totals" table that
  could fall out of step. An index on (part, time) keeps the queries fast.
- **Public, with no sign-in.** The page has to work exactly when sign-in is
  what is broken. It returns check results and nothing about users, and is
  cached for 30 seconds so a busy page cannot load the database.
- **Missing checks read "unknown", never "up".** If the checker itself
  stopped, an old "up" would tell visitors all is well when nobody knows.
- **The worst part decides the headline.** Any part down is a partial
  outage; all down is a major outage; any slow is degraded. Parts with no
  data are left out rather than counted as fine or broken.
- **Errors are rewritten for the public.** The stored error names internal
  hosts and ports. Visitors see what they would notice instead, such as
  "Calls connect, but shared notes during a call may not load." Relay
  addresses are public already and stay. A test guards this.
- **Relays are judged by whether messages get through.** Three or more of
  five answering is up, with a note naming any that did not; one or two is
  degraded; none is down. A message needs only one relay both sides share,
  so counting a single dead relay as degraded kept the page amber for weeks
  while messages were delivered.
- **A part's key never changes; its label can.** History is stored under the
  key (`api`, `video`, `storage`, `relays`), so renaming "Chat attachments"
  is free, but renaming `storage` would orphan its 90 days.
- **The footer dot reads once per page view;** only the status page itself
  keeps refreshing, so the dot adds one small request per page.
- **Phones show 30 days, desktops 90.** Ninety bars are too thin to tap on a
  phone. Uptime is worked out from the days actually shown, so the
  percentage matches the bar beside it.
- **Outages post their own incident.** Five minutes of down checks in a row
  opens one under a fixed title ("Video consultations cannot connect"), and
  the first check that is not down resolves it. Five minutes, not one check,
  so a blip never posts a public incident. The monitor only ever closes its
  own incidents, found by that title; anything posted by hand is left alone.

## How it fits together

```
status_monitor.rs  --every 60 s-->  service_status_samples  --read-->  GET /api/status  -->  /status page
 (backend worker)                     (Postgres, 90 days)               (public, no auth)     + footer dot
```

1. **The monitor** (`src-rust/src/components/services/status_monitor.rs`) is a
   background worker started in `main.rs` next to the other workers. Every 60
   seconds it probes each component in parallel, each with a 5 second timeout,
   and writes one row per component. Once an hour it deletes rows older than 90
   days.
2. **The table** `service_status_samples` (migration
   `db/migrations/089_service_status.sql`) holds one row per component per
   probe: `component`, `status` (`up`, `degraded`, `down`), `latency_ms`,
   `detail` (the raw probe error) and `checked_at`. Daily uptime is worked out
   from these rows when the page is read, so there is no rollup table to keep
   in step.
3. **The endpoint** `GET /api/status` (`src-rust/src/components/api/status.rs`)
   is public, registered next to `/api/version`, so the page still loads when
   sign-in is what is broken. It is cached for 30 seconds
   (`Cache-Control: public, max-age=30`).
4. **The page** (`src/components/Status/StatusPage.tsx`, helpers in
   `statusModel.ts`) shows an overall banner, then each component with its state,
   a one-line description of what it covers, and a bar of daily uptime (90 days
   on a desktop, 30 on a phone), then recent incidents. It refreshes every 60 s.
5. **The footer link** (`src/components/Status/StatusLink.tsx`) reads the same
   endpoint once per page view and colours its dot: green operational, amber
   degraded, red outage, grey unknown.

## What is checked

| Component (key) | Shown as | Probe | Degraded | Down |
| --- | --- | --- | --- | --- |
| `api` | API and sign-in | `SELECT 1` on the database | answer over 1 s | error or timeout |
| `video` | Video consultations | PeerJS (call signalling) and Yjs (shared notes) answer over HTTP | Yjs unreachable, or slower than 2 s | PeerJS unreachable |
| `storage` | Chat attachments | existence check in the messaging bucket (works with S3 and the local-disk fallback) | slower than 2 s | error or timeout |
| `relays` | Nostr relays | each relay's NIP-11 info document over HTTPS | fewer than three of five reachable, or slower than 2 s | none reachable |

The relay list defaults to the five relays the web app uses. Rename a label in
`COMPONENTS` freely; never change a key, or that component's history is
orphaned.

### Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `STATUS_RELAYS` | the app's five relays | comma-separated relay URLs to probe |
| `STATUS_PEERJS_URL` | `http://peerjs:9000/peerjs` | the PeerJS server as the backend reaches it (Docker service name) |
| `STATUS_YJS_URL` | `http://yjs:1234/` | the Yjs server as the backend reaches it |

Locally the Docker names do not resolve, so set these to `https://localhost:…`.
Local Yjs and PeerJS use a self-signed certificate that the probe does not trust,
so "Video consultations" shows degraded on a laptop. That is expected.

## The response

`GET /api/status` returns camelCase JSON:

- `overall`: `operational`, `degraded`, `partial_outage`, `major_outage` or
  `unknown`. Worst component wins: all down is a major outage, any down is a
  partial outage, any degraded is degraded. Components with no data are ignored.
- `generatedAt`
- `components[]`: `key`, `name`, `status` (`up`, `degraded`, `down`,
  `unknown`), `latencyMs`, `detail`, `checkedAt`, `uptimePercent`, and `days[]`
  of `{ date, up, degraded, down }` counts for the last 90 days.
  A component with no sample in the last 3 minutes reads `unknown`, never an old
  `up`.
- `incidents[]`: the latest 10.

**`detail` is never the raw error.** The stored detail names internal hosts and
ports. The endpoint replaces it with what a user would notice ("Calls connect,
but shared notes during a call may not load."). Relay URLs are public and stay.
A test in `status.rs` guards this.

## Incidents

**Automatic:** when a part has been down for five checks in a row (five
minutes), the monitor opens an incident with impact `major` and a fixed title
per part, and resolves it on the first check that is not down.

**By hand,** for anything the checks cannot see, such as planned maintenance:

```sql
INSERT INTO service_incidents (title, body, impact, state, component)
VALUES ('Video calls failing to connect', 'We are investigating.', 'major', 'investigating', 'video');

UPDATE service_incidents SET state = 'resolved', resolved_at = now(), updated_at = now() WHERE id = 1;
```

`impact` is `minor`, `major`, `critical` or `maintenance`; `state` is
`investigating`, `identified`, `monitoring` or `resolved`; `component` is a key
from the table above, or NULL for the whole service.

## Running it

1. Apply the migration: `psql "$DATABASE_URL" -f db/migrations/089_service_status.sql`
   (idempotent).
2. Restart the backend. The first samples appear within a minute.
3. Open `/status`, or follow the footer link.

## Where the code lives

| Part | File |
| --- | --- |
| The checker (timer, four checks, pruning) | `src-rust/src/components/services/status_monitor.rs`, started from `main.rs` |
| The public address `GET /api/status` | `src-rust/src/components/api/status.rs`, registered in `main.rs` |
| The two tables | `db/migrations/089_service_status.sql` |
| The page at `/status` | `src/components/Status/StatusPage.tsx`, route in `src/components/Routes/Routes.tsx` |
| Day colours, uptime, headline | `src/components/Status/statusModel.ts` |
| The footer "Status" link and dot | `src/components/Status/StatusLink.tsx` |

## How it is tested

- **Backend (Rust):** slow answers count as degraded; relays are degraded
  when only some answer; relay addresses are turned into their HTTPS form;
  the overall state reflects the worst known part; and the public detail
  never shows an internal host.
- **Web (Vitest), `src/__tests__/status/statusModel.test.ts`:** how a day is
  coloured, the day's tooltip, the headline naming the affected parts, and
  uptime counted over only the days shown.

## What it does not cover yet

In order of value:

1. **The backend being down.** The monitor runs inside the backend, so if the
   backend or its server is down, the page cannot load at all. A free check from
   outside (for example a scheduled GitHub Actions job hitting `/api/status`
   every few minutes) is the fix.
2. **Payments.** Lightning payments (the paywall service) are not probed.
3. **The TURN server.** Calls behind strict networks need coturn; only PeerJS
   and Yjs are checked.
4. **Document storage.** Only the chat attachments bucket is probed, not the
   media, documents or identity buckets.
5. **An admin screen for incidents**, so posting one does not need SQL.
6. **Notifications.** No email or feed when something goes down.
