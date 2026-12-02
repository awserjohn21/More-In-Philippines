# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- **Maintainers, quick glance.** Open the monitor for a few seconds to see whether main is green, what is running, and whether a deploy went through. Some sign in to cancel CI runs or deploy to the test server.
- **Developers digging into a failure.** Open a CI run, then a job, then its steps and log, to see why something went red.

## Product Purpose
A live page on the office mini PC (dev-1) that shows where MoreInLaw's CI and deploys stand: what each server runs, what ngit-ci is running and queuing, and the health of the Docker host and the network line both depend on. Success is a maintainer knowing what is happening now, and a developer reaching the failing step's log, in seconds.

## Positioning
One self-hosted page that joins things no hosted CI dashboard sees together: ngit-ci runs over Nostr relays, the auto deploy to the test server and production, the runner host itself, and the office connection's speed and relay reachability.

## Operating Context
- Served by nginx on dev-1 at https://192.168.1.90:8787 (and https://192.168.1.90); live over Server-Sent Events (`/api/stream`), no refresh.
- Covers two repositories: Online and Offline (code names; users read "MoreInLaw").
- Office line has packet loss; CI downloads can stall, so connection state is part of the story.
- Maintainer actions sign with a Nostr extension (nos2x), which needs https or localhost.

## Capabilities and Constraints
- Sections today: Overview, CI (runs, queue with estimated start/end, runners, run → jobs → steps → log), Deploys (main → test → production, version history with deploy steps), Docker, Host & services, Connection (CI and deployment reachability, speeds, history), About.
- Deep links by hash (`#overview`, `#ci`, `#run-<8 hex>`, …) must keep working.
- Maintainer actions: sign in, cancel a CI run, deploy to test. Signed, audited.
- React + TypeScript + Vite in `web/`; Python server in `deploymon/`.
- Redesign scope (2026-12-02): the whole UI may change; no data or function may be lost.

## Evidence on Hand
Live data from the running instance; no screenshots or marketing material needed. Never fabricate run results, versions, or speeds in shipped UI.

## Product Principles
1. What is happening now comes first: running CI, the queue, and in-progress deploys lead the first screen.
2. Every red state names its cause and is one click from the log or step that explains it.
3. A glance answers; a click explains. Detail lives one level down, never on the first screen.
4. Live means live: state changes appear without refresh and say how fresh they are.
