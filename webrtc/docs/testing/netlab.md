# Video-call network lab

Robot participants join a real MoreInLaw call from pretend homes on different kinds of networks.
The lab measures, for every pair, which path the call took and how good it was. Use it to see what
goes wrong before a real client hits it, and to prove a fix works.

Local only. There is no CI job, because it needs Docker and the whole dev stack.

## Run it

```bash
cd webrtc
npm run netlab:run                          # everything; opens the report at the end
npm run netlab:run -- --no-turn-tls         # Caddy without the relay rule (no relay on 443)
npm run netlab:run -- --grep mixed          # one scenario; any Playwright option works
npm run netlab:run -- --no-build --keep     # reuse the last app build; leave the lab running
```

Stop your normal `npm run dev` first. The lab needs the dev servers in a different mode (below),
and `run.sh` refuses to start while they hold the ports. Afterwards start `npm run dev` again.

The first run downloads the Playwright image (about 2 GB) and builds the lab images.

Needs: Docker with Compose, `mkcert` (already used for the dev certificates), and `webrtc/.env.e2e`
with an approved lawyer (see [e2e-playwright.md](e2e-playwright.md)). That lawyer's room hosts
every call, and the other participants join through a guest link, so no other accounts are needed.

## What is in the lab

```
         "internet" 203.0.113.0/24: app (Caddy + production routes + relay rule), TURN relay, 2nd STUN
                       |              |               |               |               |
                  router h1      router h2       router h3       router h4       router h5
                  normal NAT     normal NAT      strict NAT      UDP blocked     443 only
                    |   |           |   |           |   |           |               |
                  h1a  h1b          h2a             h3a             h4a             h5a
```

- **Routers** (`router/router.sh`) are Linux containers doing NAT with iptables:
  - `nat`: one public port per socket, which STUN hole punching gets through.
  - `strict` (`--random-fully`): a new port per destination, so the relay is needed.
  - `udp-blocked`: only TCP gets out.
  - `tcp443-only`: only TCP port 443 gets out.
  - `router.sh impair "<netem>"` adds delay, loss or a speed cap in both directions.
- **Bots** are Playwright's Chromium with a fake camera (moving pattern), microphone (beep) and
  screen (a scrolling full-HD page), each with **one** network interface, its home. Playwright reaches them through a port
  forward on the router. A second interface would give Chrome a direct path no real participant
  has.
- **The app** is a production-style build (`dist-netlab/`) behind Caddy with the real
  `caddy/routes.caddy`. Behind it are your dev servers in lab mode: `e2e/netlab/backend-env.sh`
  sets `USE_HTTPS=false` (as production runs behind Caddy) and points `TURN_URIS` at the lab
  relay. STUN is the lab relay only (`VITE_STUN_URLS`). The public STUN servers would report this
  machine's real address.
- **The relay** runs the repo's own `coturn/turnserver.conf` unchanged. The lab's "public" range is
  not in its `denied-peer-ip` list, so production's settings work here as they do live.
- **The relay on 443** is Caddy's, as in deployments: the lab's Caddy is the deployments' own build
  (`Dockerfile.frontend`, stage `caddy-l4`) and imports the real `caddy/turn-relay.caddy`, so
  `turn.lab.test` on 443 reaches coturn on 3478. `--no-turn-tls` swaps that rule for an empty stub
  (`caddy/no-relay.caddy`), which is how deployments ran before it.

### Lab limits, on purpose

- Chrome normally hides a computer's local address behind a `.local` name, which does not resolve
  on a Docker bridge. The bots show their real local address instead
  (`--disable-features=WebRtcHideLocalIpsWithMdns`), so two people in one home connect on the LAN
  as they would at home. A network that blocks `.local` lookups (some office Wi-Fi) is therefore
  not covered; there, our diagnostic reports the pair as "routed out and back" (hairpinned).
- Routers drop unsolicited packets aimed at themselves, as home routers do. Answering them broke
  direct connections between two normal homes (see `router.sh`).

## The tests

| Test | What it shows | Fails the run? |
|---|---|---|
| `verdict.spec.ts` | Grade boundaries | yes |
| `calibrate.spec.ts` | Each router behaves as labelled (probe: `bot/natprobe.mjs`). If not, no call test runs. | yes |
| `mixed-mesh.spec.ts` | 5 people across h1–h4: every pair connects on the path its networks allow, audio and video flow, the shared screen reaches everyone, and `__videoDiag()` agrees with the browser | yes |
| `strict-443.spec.ts` | A guest on a 443-only network connects through the relay over TLS, by way of Caddy | yes (fails with `--no-turn-tls`, by design) |
| `impairment.spec.ts` | One person on a bad connection: delay, 2/5/10% loss, 500 kbit/s, then a 10 s outage and how long recovery takes | no, report only |
| `size.spec.ts` | 3 and 5 people (a room holds at most 5), every router strict (all relayed), with a shared screen; relay quota refusals | no, report only |

## Reading the report

`npx playwright show-report netlab-report` (`run.sh` opens it). Each test attaches:

- **A table per pair**, read as "from ← to": what `from` received from `to`. Columns:
  - **path**: `lan`, `stun`, `relay-udp`, `relay-tcp`, `relay-tls`, or `none` (not connected).
  - **app says**: our own diagnostic's tier and verdict, the same as in `[conn]` logs.
  - **grade** and **why**:

    | | good | degraded | bad |
    |---|---|---|---|
    | delay | under 150 ms | 150–300 ms | over 300 ms |
    | audio loss | under 1% | 1–5% | over 5% |
    | jitter | under 30 ms | 30–60 ms | over 60 ms |
    | audio filled in | under 2% | 2–5% | over 5% |
    | video | 12 fps or more | 5–12 fps | under 5 fps |

    Any video freeze makes the pair at least degraded.
  - **encoder held back by**: `cpu` means this laptop ran out of CPU (marked *lab CPU limit*),
    not the network. Five Chromes encoding for each other on one laptop hit this first.
- **A video and a last screenshot of every bot.**

## When it fails

| Message | Cause |
|---|---|
| `Your normal 'npm run dev' is still running` | Stop it (Ctrl+C), run again. |
| `The dev servers never became reachable from the lab` | Look at `e2e/netlab/.logs/dev.log`. If the servers are up, this machine's firewall blocks the lab's uplink (10.250.0.1). |
| A `calibrate` test fails | Docker's own firewall rules changed how a router behaves. Every call result would be wrong; fix the lab first. |
| Guest sees "Internal server error" on Join and knock | Local DB is missing a migration (138 creates `room_guest_sessions`). Check `e2e/netlab/.logs/dev.log`, apply what `main` added. |
| `never saw the lawyer's access token` / login times out | `E2E_LAWYER_NSEC` in `.env.e2e` is wrong, or the lawyer does not exist in the local DB. |
| `guest link refused: 404` | That lawyer has no room yet (`rooms` row). |

## What a run leaves behind

Each call's guest link is cancelled when the call closes, which signs the guests out and removes
their throwaway accounts. If a run is killed halfway, local cleanup:

```sql
UPDATE room_guest_links SET closed_at = now() WHERE closed_at IS NULL AND created_by = <lawyer id>;
```

then let the lawyer cancel any link left in the Guest link dialog.

## Stop it

`npm run netlab:down` removes the lab's containers and networks. Images, `e2e/netlab/.certs/` and
the lab's TURN secret (`e2e/netlab/.netlab.env`) stay; all are gitignored and lab-only.
