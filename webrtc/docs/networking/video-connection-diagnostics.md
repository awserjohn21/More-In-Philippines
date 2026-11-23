# Diagnosing a video connection failure

How to find out *why* two participants couldn't see each other, instead of guessing.

## Why not `chrome://webrtc-internals`

It's a good tool and worth keeping open, but it caps out exactly where our problem is:

- **One side only.** It shows this browser's connections. "A and B never connected" cannot be
  explained from A's view alone — you can't tell "B sent no candidates" from "B sent candidates
  we couldn't use".
- **One browser.** Chrome only. Nothing equivalent on Safari or Firefox, and mobile Safari is
  where several reported problems live.
- **Nothing above the transport.** It has no idea who dialed whom, who won the glare race, what
  the presence roster said, or why the reconciliation sweep scheduled a redial. Those are this
  app's decisions, and a standoff in them looks identical to a NAT problem from the transport's
  point of view.
- **Gone when the tab closes.** Nothing to export, attach to a ticket, or compare with last week.

`src/components/Video/sessionDiagnostics.ts` records all of the above and survives the tab.

## The three console commands

Run these in the browser console **while still in the room**, or right after it ends.

| Command | What it gives you |
|---|---|
| `__videoDiag()` | One line per peer: tier reached, selected candidate pair, connect time, dial count, candidate tallies. **Start here.** |
| `__videoDiagSave()` | Downloads the full export as JSON, named `video-diag_<room>_<peerid>.json`. |
| `__videoDiagJson()` | Same content as a string, if you'd rather paste than attach a file. |

A `__videoDiag()` line reads like this:

```
a3f9c2e1  tier=lan  pair=host/host  connect=1840ms  dials=1  local[h4 s2]  remote[h3 s1]
    → connected-lan: Direct on the local network
7b1d8004  tier=failed  pair=—  connect=—  dials=6  local[h2 s0 mdns]  remote[h0 s0]  err="ice failed"
    → no-remote-candidates: Far side sent no candidates — a signaling failure, not a NAT one
```

The `→` line is the **verdict**: the recorder applies the diagnostic rules itself rather than
leaving you to interpret candidate counts. The first peer connected directly on the local
network. The second never connected — and the verdict points at *signaling*, not NAT, because
the far side's candidates never arrived at all.

### The verdicts

| Verdict | Means | Where the fix lives |
|---|---|---|
| `connected-lan` | Direct on the local network. Best case. | — |
| `connected-stun` | Direct across networks via STUN. Working as designed. | — |
| `connected-hairpinned` | Both peers are behind the **same NAT** but connected via reflexive addresses — media left the building and came back. Works, costs latency. | Network/router (hairpinning), not the app |
| `connecting` | Too early to judge. | — |
| `no-remote-candidates` | The far side never sent a single candidate. A **signaling** failure — their OFFER/CANDIDATE messages never arrived — not an ICE one. | Signaling transport: see the dial staggering in `VideoConference.tsx` |
| `mdns-blocked` | Only `.local` host candidates, no reflexive fallback. The network blocks mDNS, so same-LAN peers can't resolve each other. | Network config |
| `no-stun-reflexive` | Neither side got a reflexive candidate — STUN itself unreachable (UDP blocked, or every STUN server failed). Check `ice-config` and `candidate-error` events. | STUN reachability / egress filtering |
| `symmetric-nat-or-hairpin` | Both sides had reflexive candidates and still couldn't pair. | No STUN-only remedy exists for this one |
| `unknown` | Inventory matches no known rule. Deliberately not a guess. | Read the raw events |

`no-remote-candidates` is the one worth knowing by name: it means the handshake never completed,
which is a fundamentally different problem from "we handshook fine but couldn't find a network
path." Those two get confused constantly, and they need opposite fixes.

## Collect from *everyone*

This is the part that matters and the part people skip. **Have every participant run
`__videoDiagSave()`**, then compare the files. Each export carries the room id and wall-clock
timestamps, so two files line up directly.

One side's log genuinely cannot distinguish "they never sent candidates" from "we discarded
theirs". Two sides can.

## Checking the recorder's reasoning

The verdict is derived, not magic. These are the raw signals behind it — worth reading when a
verdict says `unknown`, or when you want to confirm it reached the right conclusion.

| Raw signal | What it indicates |
|---|---|
| `pair=host/host` | Direct on the local network. |
| `pair=srflx/srflx`, **same reflexive address on both sides** | Same NAT, routed out and back — hairpinning. The matching public address is the proof. |
| `local[... mdns]` with `s0` | Chrome hid the host addresses behind `.local` names and no reflexive fallback was gathered. |
| `remote[h0 s0]` | The far side sent nothing — signaling, not ICE. |
| `s0` on both sides | STUN never answered. Cross-check `ice-config` (which servers were configured) and `candidate-error` (which ones failed). |
| `s`>0 both sides, still failed | Both had reflexive candidates and still couldn't pair. |
| `dials` climbing with no connect | Check for `glare-deferred` with no matching `glare-won` on the other side — an app-level standoff, not a network problem. |

## What's in the export

- `session` — room id, own peer id, start/export time, userAgent, app version.
- `peers[]` — per-peer summary: **`verdict`** (see table above), tier, selected pair, time to
  connect, dial count, ICE state transitions, candidate tallies
  (`host`/`srflx`/`prflx`/`relay`/`mdns`/`udp`/`tcp`), addresses, `srflxAddresses` (reflexive
  only — the same-NAT test that survives mDNS), last error.
- `events[]` — the ordered timeline: `ice-config`, `dial` (tagged with `batchId`/`batchSize`
  when part of one staggered fan-out), `glare-won` / `glare-deferred` / `glare-self-promoted`,
  `candidate`, `candidate-error`, `gathering-complete`, `state`, `selected-pair`,
  `peer-stuck-threshold`, `peer-rebuild`, `peerjs-error`, `peerjs-disconnected`,
  `session-start` / `session-end`.

Leaving the room records `session-end` but does **not** clear anything — the export stays
available after the call, which is usually when people think to grab it. It only means a later
rejoin of the same room starts a fresh session instead of inheriting the old one's peers and
timestamps.

Bounded at 1,000 events; oldest drop first. Credential-shaped strings are redacted on the way in.

### Two events worth grepping for first

- **`peerjs-disconnected`** — the client's one signaling WebSocket dropped. Its `parkedPeerCount`
  says how many dials were waiting at that moment. Several of these clustered around a join is
  the signature of a weak link stalling the shared signaling socket, which is a different problem
  from any NAT issue and has a different fix.
- **`peer-stuck-threshold`** — the reconciliation sweep has retried this peer
  `STUCK_PEER_ATTEMPT_THRESHOLD` (5) times with no connection, ~30s in. This is the same moment
  the participant's tile switches from "Connecting…" to "Still trying to connect…". The retry
  itself continues regardless — it is deliberately uncapped.

### Careful: there are two different fives

| Constant | Counts | After it | Terminal? |
|---|---|---|---|
| `STUCK_PEER_ATTEMPT_THRESHOLD` = 5 | sweep re-dials to **one peer** (~30s) | that peer's tile says "Still trying to connect…" | **No** — retrying continues forever |
| `MAX_PEER_REBUILDS` = 5 | rebuilds of the **whole `Peer` object** (~31s, 1s/2s/4s/8s/16s) | banner: "reconnecting failed 5 times", with Retry | **Yes** |

They mean entirely different things and are easy to mix up when reading an export.

## Why the timings look spread out

Every action that writes to the signaling socket — outgoing dials, sweep re-dials, and inbound
answers — passes through one shared pacer (`src/components/Utils/signalPacer.ts`) that keeps
successive actions `DIAL_STAGGER_MS` apart.

One clock, not one per path, because PeerJS gives each client a **single** WebSocket for the whole
mesh: two independently-spaced batches can still land on the same millisecond, and on a lossy link
TCP head-of-line blocking then stalls every queued handshake together rather than just one peer's.

So in an export, `dial` and answer timestamps for one join should appear **spread** rather than
stacked. If they're stacked, the pacer isn't being reached from some path — that is itself the
finding.

## Filing it on a ticket

The escalation widget attaches a **narrower** digest — counts and types, no candidate addresses
— because that path can end up in a public GitHub issue. The full export from
`__videoDiagSave()` keeps addresses, since knowing whether two peers share a subnet is the whole
point of the LAN diagnosis. Share that file directly with the team rather than pasting it into a
public issue.

## Related

- ICE configuration: `src/config/api.ts` (`PEER_CONFIG.config.iceServers`, from `VITE_STUN_URLS`)
- Per-call quality telemetry: `src/components/Utils/videoStats.ts`, enabled with
  `__videoStatsOn()` or `?videostats`
- LAN test setup: [LAN_TESTING_VIDEO_CONFERENCE.md](./LAN_TESTING_VIDEO_CONFERENCE.md)
- Sound cutting out during a call: [Reading a call's audio-health log](../video/audio-health-logs.md)
