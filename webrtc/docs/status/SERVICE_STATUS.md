# Service status

MoreInLaw Online has its own public status page at `/status`, in the spirit of
status.openai.com or the X developer status page, built in-house with no paid
third party. A "Status" link with a live dot sits at the bottom right of the
site footer.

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
| `relays` | Nostr relays | each relay's NIP-11 info document over HTTPS | some relays unreachable, or slower than 2 s | none reachable |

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

Posted by hand for now:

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
