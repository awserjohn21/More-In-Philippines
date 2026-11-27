// Turns one person in the call down for the host only, without changing what anyone else hears.
// This runs when the host drags "Volume for you" on someone's tile. If it fails the host hears
// that person at full volume, hears them twice, or hears nothing from them.

// iPhone Safari ignores HTMLMediaElement.volume, so below 100% the sound goes through a gain
// node and the element is muted. The element keeps its stream: Chrome plays a remote WebRTC
// stream through Web Audio only while a media element also holds it.
const taps = new Map<string, { source: MediaStreamAudioSourceNode; gain: GainNode }>();

export function setPeerVolume(
  ctx: AudioContext,
  peerId: string,
  stream: MediaStream,
  el: HTMLMediaElement,
  volume: number,
): void {
  if (volume >= 1) {
    releasePeerVolume(peerId);
    el.muted = false;
    return;
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  let tap = taps.get(peerId);
  if (!tap) {
    const source = ctx.createMediaStreamSource(stream);
    const gain = ctx.createGain();
    source.connect(gain);
    gain.connect(ctx.destination);
    tap = { source, gain };
    taps.set(peerId, tap);
  }
  tap.gain.gain.value = Math.max(0, volume);
  el.muted = true;
}

export function releasePeerVolume(peerId: string): void {
  const tap = taps.get(peerId);
  if (!tap) return;
  tap.source.disconnect();
  tap.gain.disconnect();
  taps.delete(peerId);
}
