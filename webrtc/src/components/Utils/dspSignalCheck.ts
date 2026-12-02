// Notes how loud the microphone and the noise-cancelled sound are a few seconds into a call, so
// support can tell a quiet person from noise cancellation that has stopped sending sound. This
// runs when the user joins a call, reconnects, changes headset or toggles noise cancellation. It
// only writes to the browser console and never changes the call's audio.

export interface SignalPeak {
  peak: number;
  state: string;
}

/**
 * Reports *why* a side reads silent, not just that it does: a muted track, a dead track and
 * genuine silence on a live track all look identical as a bare number.
 *
 * Uses its own throwaway AudioContext rather than the live DSP context. A first version added a
 * second source node onto a track already wired into the DSP context's graph, which read as
 * permanent silence: Chromium does not reliably fan a track out to a source node created after
 * the fact in the same context.
 */
export async function measurePeak(stream: MediaStream, samples = 4, gapMs = 50): Promise<SignalPeak> {
  const track = stream.getAudioTracks()[0];
  if (!track) return { peak: 0, state: "no-track" };
  if (!track.enabled) return { peak: 0, state: "disabled(muted)" };
  if (track.readyState !== "live") return { peak: 0, state: track.readyState };

  const tapCtx = new AudioContext();
  try {
    if (tapCtx.state === "suspended") await tapCtx.resume();
    const analyser = tapCtx.createAnalyser();
    analyser.fftSize = 512;
    tapCtx.createMediaStreamSource(stream).connect(analyser);
    // Float, not getByteTimeDomainData: one byte step is 1/128, so anything under about -42 dB
    // read as exact silence and a quiet person looked like a dead chain.
    const buf = new Float32Array(analyser.fftSize);

    // An analyser sampled the instant it is connected reads all-zero until a processing block
    // has flowed through it, so sample over a short window and keep the max.
    let peak = 0;
    for (let sample = 0; sample < samples; sample++) {
      await new Promise((r) => setTimeout(r, gapMs));
      analyser.getFloatTimeDomainData(buf);
      for (const v of buf) {
        const amplitude = Math.abs(v);
        if (amplitude > peak) peak = amplitude;
      }
    }
    return { peak, state: "live" };
  } finally {
    tapCtx.close().catch(() => {});
  }
}

const toDb = (peak: number) => (peak === 0 ? "-inf" : `${Math.round(20 * Math.log10(peak))}`);

export const formatSignalCheck = (input: SignalPeak, output: SignalPeak) =>
  `signal check (5s) — input ${toDb(input.peak)}dB [${input.state}], ` +
  `output ${toDb(output.peak)}dB [${output.state}]`;
