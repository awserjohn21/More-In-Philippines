# Host volume and mute

The room's lawyer (the host) has a ⋮ button on every other person's video. On a computer it appears on hover or keyboard focus. On a phone it is always visible and opens a sheet from the bottom.

## Volume for you

A slider from 0 to 100%. It changes only what the host hears, and the other person is not told. It lasts for the current call and resets to 100% when either side rejoins.

Below 100%, that person's sound plays through Web Audio (`remoteVolume.ts`) and their video element is muted, because iPhone Safari ignores `HTMLMediaElement.volume`. The element keeps its stream, because Chrome only plays a remote WebRTC stream through Web Audio while an element also holds it. The audio context follows the speaker picked in Settings where the browser supports `AudioContext.setSinkId`.

## Mute for everyone

Turns the person's microphone off for the whole room. The host cannot turn anyone's microphone back on, and the person can unmute at once. A muted person sees "The host muted you." with an Unmute button.

1. The host's browser sends `{type: "force-mute", to: <peerId>}` on the presence socket.
2. The server (`video_conference.rs`) drops it unless the sender's JWT `user_id` owns the room (`owns_room`), and delivers it only to a peer seated in that same room.
3. The muted browser turns its own microphone off and sends the usual `mute` broadcast, so every tile shows the mic-off icon.

A force-mute is not saved. Someone who refreshes rejoins with their own microphone setting.

The presence socket no longer relays raw payloads between peers. Unknown message types are logged and dropped. The old relay let any participant send any text to any peer id, in any room, which was enough to fake "session ended", "admitted" or a host's mute.

## Sound on join

Other people's sound now starts on. Everyone has tapped Join and is using their own microphone by then, which is what Chrome and Safari need before they allow sound. If a browser still refuses (`NotAllowedError`), the video plays muted and the "Enable sound" prompt appears as before.
