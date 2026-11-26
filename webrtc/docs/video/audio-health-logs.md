# Reading a call's audio-health log

How to find out *why* sound cut out in a video call, from the server log, without asking anyone
in the call to export anything.

Every participant's browser reports its sound to the backend over the call's existing signalling
socket: a summary once a minute, at once when sound drops, and the moment something happens to
the microphone, the connection or the computer. The backend writes each report as plain
`[audio-health]` lines. It sends numbers only: no names, IP addresses, npubs or device labels.
Every string is checked against a short fixed pattern before it reaches the log.

Code: `src/components/Video/audioHealthReporter.ts`, `audioEventTracker.ts`,
`src/components/Utils/audioStats.ts`, `dspCutMonitor.ts` (browser);
`src-rust/src/components/websockets/audio_health.rs` (format, tests).

## Watching a call

```bash
# during the call, about 1 s behind, straight from the backend container
webrtc/scripts/audio-health-logs.sh live --room 22

# after the call, from GCP Cloud Logging (survives restarts and log rotation)
webrtc/scripts/audio-health-logs.sh call 22 --since 3h

# local backend
cargo run 2>&1 | webrtc/scripts/audio-health-logs.sh format
```

The room ID is the `room` value in the call's address bar. `--server test` points at the test VM.
The script shortens each server line to one row in your local time, adds who joined and left,
and hides gcloud's tunnel notices:

```
10:54:32          ▶ lawyer 22-17-b0  joined
11:04:31  t 9m59  · lawyer 22-17-b0  mic ok  firefox
11:16:25          ▶ client 22-17-a8  joined
11:19:22  t 2m57  ✖ client 22-17-a8  mic CUT 0.4s/3  quiet -46dB  hears 22-17-b0 network-loss  loss 2.6% rtt 263ms relay
11:19:31  t24m59  ! lawyer 22-17-b0  ice-state  other 22-17-a8  state disconnected
11:20:33          ■ client 22-17-a8  SUMMARY call 4m07  25/26 bad  cut 9.5s/48  network loss 25  worst t0m(mic)
11:20:33          ◀ client 22-17-a8  left
```

`t` is time since that person joined. A row leaves out empty fields, the normal `direct` path and
settings at their default, and shows the browser only the first time. `✖` and red mark a problem,
`!` an event, `⏱` the session time limit. Names and full session IDs are never printed. A line
the script does not recognise is shown as the server wrote it; the field tables below describe
that raw form, which is also what Logs Explorer holds. Summaries show in bold. If `call` finds nothing, the VM's Ops Agent may not
be shipping logs: `call 22 --from-vm` reads the container instead. Both commands are read-only.

## Read the SUMMARY first

Each participant gets one line when they leave, even if their tab crashed or lost its network:

```
[audio-health] SUMMARY room=22 side=lawyer peer=1a2b3c4d call=48m12s | reports=48 bad_reports=6 | mic_cut_total=19.4s/97 network_loss=0 glitch_no_loss=0 | warn_events=mic-track-muted:2 dropped_events=0 | worst=t26m(mic) | nc=on
```

`worst=t26m(mic)` says where to look next: minute 26, and the cause was on this person's
microphone side.

## The minute lines

One line per participant per minute, per other participant they hear:

```
[audio-health] t=26m10s room=22 side=lawyer peer=1a2b3c4d other=9c1e77ab mic=cut hearing=ok | loss=0.0% uplink_loss=0.0% concealed=0.3% rtt=40ms glitch=0ms path=direct | mic_cut=2350ms/14 mic_speech=31s mic_quiet_p10=-58dB | nc=on eq=on share=on muted=off browser=chrome trigger=dropout period=12s
```

| Field | Meaning |
|---|---|
| `t` | Time since this participant joined, by the server's clock |
| `side` | `lawyer` if this is the room's owner, else `client`. Decided by the server, not the browser |
| `mic` | What this person's **own** microphone chain did to what they said |
| `hearing` | What this person **received** from `other` |
| `loss` / `uplink_loss` | Packets lost coming in / reported lost going out |
| `concealed` | Share of played sound the browser had to invent to cover gaps |
| `glitch` | Sound invented on the listener's side, not because of the network (Chrome only) |
| `path` | `direct` or `relay` (through the TURN server) |
| `mic_cut` | Speech muted by noise cancellation before it was sent: total ms / number of cuts |
| `mic_quiet_p10` | How quiet this speaker gets (10th percentile of speech level). Below about -50 dB, noise cancellation starts cutting words |
| `trigger` | `periodic`, `dropout`, `event` or `leave` |

## Verdicts and where they point

| Verdict | Means | Points at |
|---|---|---|
| `mic=cut` | Speech went in, near-silence came out | Noise cancellation (the gate or RNNoise) on the **speaker's** computer |
| `mic=no-packets-sent` | Nothing sent while not muted | The speaker's microphone or browser |
| `hearing=network-loss` | Packets lost on the way | The network; check `path` and `rtt` |
| `hearing=glitch-no-loss` | Gaps with no loss | The **listener's** computer (CPU); check `cpu-pressure` events |

A cut that shows as `mic=cut` on the speaker's line, with `hearing=ok` on the listener's line, is
the speaker's noise cancellation. A silence that arrives is never a dropout on its own: the
noise gate sends pure silence whenever someone is just listening.

## Events

Written the moment they happen. Paired events carry how long the gap lasted:

```
[audio-health] EVENT t=26m04s room=22 side=lawyer peer=1a2b3c4d event=mic-track-muted
[audio-health] EVENT t=26m09s room=22 side=lawyer peer=1a2b3c4d event=mic-track-unmuted gap_ms=5100
```

| Event | Warning? | Means |
|---|---|---|
| `mic-track-muted` / `-unmuted` / `-ended` | muted, ended | The system took the microphone, a headset switched or was unplugged |
| `remote-track-muted` / `-unmuted` | muted | The other person's sound stopped arriving |
| `devices-changed` | | Audio devices changed (`audio_in`, `audio_out` counts) |
| `mic-switched` | | The call moved microphones on its own: `reason=pinned` at start (the browser's "default" was swapped for the same mic by its own id, so plugging another one in cannot move the call), `reason=unplugged` after the mic in use went away |
| `dsp-suspended` / `dsp-resumed` / `dsp-fallback-raw` | suspended, fallback | Noise cancellation stopped; fallback means it was switched off for the rest of the call |
| `playback-failed` / `playback-stalled` | yes | The listener's browser could not play the other person |
| `ice-state` | disconnected, failed | Connection state changed |
| `path-changed` | | Switched between `direct` and `relay` |
| `tab-hidden` / `tab-visible` | | The call tab went to the background and back |
| `self-muted` / `self-unmuted` | | The mute button |
| `cpu-pressure` | serious, critical | The computer is under load (Chrome only) |
| `dropped` | yes | More than 20 events in a minute; this many were not written |

## Logs Explorer queries

`call` runs these for you; for the GCP console:

- every problem in one call: `jsonPayload.message:"[audio-health]" AND jsonPayload.message:"room=22" AND jsonPayload.message:"WARN"`
  (the level is in the shipped line in both `LOG_FORMAT`s; GCP's own severity field is not set, so
  the severity dropdown does not filter these)
- each person's verdict for a call: `jsonPayload.message:"[audio-health] SUMMARY" AND jsonPayload.message:"room=22"`
- every call where speech was cut: `jsonPayload.message:"mic=cut"`
- lining up the time warning: `jsonPayload.message:"room" AND (jsonPayload.message:"[audio-health]" OR jsonPayload.message:"time limit")`

The server's own `[session] approaching time limit` line is in the same log, so a report like
"lost sound when the remaining-time notice appeared" can be matched by time.

## Measuring the microphone chain locally

`e2e/audio-dsp-dropout.spec.ts` plays a speech clip through the real noise-cancellation chain at
normal, quiet and distant volume and reports how much speech it mutes. Make the clip with
`bash e2e/support/make-speech-fixture.sh` (or pass your own with `E2E_SPEECH_WAV`), start
`npm run dev`, then `npx playwright test e2e/audio-dsp-dropout.spec.ts`. What counts as speech
comes from the clip itself: anything 10 dB above its own background.

To compare gate settings, list them in `E2E_GATE_CANDIDATES`, for example
`E2E_GATE_CANDIDATES=current,none,o55h300f`. `current` is what ships, `none` is RNNoise with no
gate, and `o<open>h<hold>f` opens at -open dB, closes 10 dB lower, holds for hold ms, and fades
in over 5 ms and out over 80 ms.

On 2026-11-25, with 30 s of a real voice on a laptop mic, the share of speech cut was:

| Setting | Normal | Quiet (-10 dB) | Distant (-20 dB) |
|---|---|---|---|
| old gate (-45 dB, hard switch, 150 ms hold) | 22.8% | 65.6% | 72.9% |
| no gate | 3-14% | 10% | 12-16% |
| `o50h300f` | 18% | 22.6% | 72.3% |
| `o55h300f` | 14.9% | 11.9% | 62.3% |
| **`o60h300f` (shipped)** | 6-7% | 18-21% | 26-29% |
| `o60h500f` | 11.8% | 14.8% | 25.9% |

Ranges are two runs. RNNoise alone cuts 3-14%, so no gate can do better than that. The aim is for
the gate to add no more than about 3 points on top of it; at quiet volume the shipped gate still adds
8-11, so one clip is not enough to tune further. Noise in the pauses stayed within 2 dB of the old gate for every
setting. The gate is kept rather than removed because one clip from a quiet room can't show its real
job: muting leftover noise between words in a noisy room.

## Related

- [Diagnosing a video connection failure](../networking/video-connection-diagnostics.md): the
  per-browser export, for connections that never come up at all.