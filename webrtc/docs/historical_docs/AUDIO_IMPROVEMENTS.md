> **Historical.** A dated working note kept for history; it describes the code as it was then. Current setup and architecture are in the root `README.md` and `webrtc/docs/`.

# Audio Processing Improvements — Noise Cancellation & Voice Enhancement

## Why we made these changes

MoreInLaw - Online's video conference was using audio settings designed for generic video calls — the kind
of defaults used for casual meetings. Legal consultations have stricter requirements: every word must
be captured clearly, clients may speak softly under stress, and law firm environments have specific
background noises (keyboard typing, colleagues talking nearby, HVAC (Heating, Ventilation, and Air Conditioning), door sounds).

We audited the code and found seven specific problems. All were fixed without changing any other part
of the app.

---

## For the attorney: what changed in plain English

### 1. Soft voices no longer get cut off

**Before:** The system had a "silence detector" that would mute audio when it thought no one was
speaking. The problem: it was set too aggressively. A nervous client speaking quietly could trigger
it mid-sentence, clipping the first word of their answer.

**After:** We lowered the silence threshold so quieter voices pass through without interruption.
Think of it like a door with a lighter spring — it now opens for a gentle knock, not just a loud
pound.

### 2. The processing order was wrong — now fixed

**Before:** The system was silencing quiet audio *before* running the noise removal model. That meant
the AI noise model never even got to hear soft speech — it had already been muted.

**After:** The AI noise model runs first, cleans up the audio, and *then* the silence detector
evaluates what remains. The AI can now do its job on every sound, including quiet ones.

### 3. Consonants and legal terms are clearer

**Before:** The compressor (the part that keeps volume consistent) was reacting too fast — in 3
milliseconds. Stop sounds like the "t" in "testimony", "p" in "plaintiff", or "k" in "contract"
happen in about 10–30 milliseconds. The compressor was dulling those sounds before they could
fully register.

**After:** The compressor now waits 8 milliseconds before engaging. Those sharp consonants survive
intact. Critical legal vocabulary becomes easier to understand — especially important when
participants have accents or speak quickly.

### 4. Volume recovers naturally between words

**Before:** After the compressor reduced volume on a loud word, it took 250 milliseconds to recover.
At normal speaking pace, the next word would arrive before recovery was done, causing an unnatural
"pumping" effect — audio that sounds like it's breathing in and out.

**After:** Recovery now happens in 120 milliseconds, matching the natural rhythm of speech. Each
word gets its own independent level — conversations sound more natural.

### 5. Low-end rumble removed more thoroughly

**Before:** We were filtering out sounds below 85 Hz. Desk vibrations, HVAC hum, and chair
adjustments produce energy in the 85–110 Hz range that was still getting through.

**After:** We now filter below 110 Hz. Human speech carries no meaningful information below this
point — only rumble. This makes voices sound cleaner without removing any speech content.

### 6. Sibilant sounds restored after noise removal

**Before:** The AI noise removal model would occasionally over-attenuate high-frequency sounds
because background noise and certain speech sounds (s, sh, f, th) share the same frequency range.
Legal terms like "this", "that", "shall", "evidence", "defense" were slightly dulled.

**After:** We added a subtle +1 dB boost above 9,000 Hz to restore what the noise model removed.
Sibilants and fricatives come through crisply again.

### 7. Volume compensation corrected

**Before:** After compression reduced the overall signal level, we were only adding back 30% of what
was lost (1.3× gain). Voices were coming through quieter than they should.

**After:** We now restore 55% more (1.55× gain), bringing perceived loudness to a consistent,
comfortable level for all participants.

---

## For developers: exact parameter changes

### `webrtc/src/components/Utils/NoiseSuppression.ts`

**Node chain order corrected** (lines 71–73):

```ts
// Before — gate runs before RNNoise (wrong)
source → NoiseGateWorkletNode → RnnoiseWorkletNode → dest

// After — RNNoise runs first, gate silences only fully dead frames
source → RnnoiseWorkletNode → NoiseGateWorkletNode → dest
```

**Noise gate thresholds lowered 5 dB:**

```ts
// Before
openThreshold: -40,   // 1.0% of full-scale amplitude
closeThreshold: -50,  // 0.32% of full-scale amplitude

// After
openThreshold: -45,   // 0.56% of full-scale amplitude  (1.78× more sensitive)
closeThreshold: -55,  // 0.18% of full-scale amplitude  (1.78× more sensitive)
```

The 5 dB shift equals a factor of `10^(5/20) ≈ 1.78×` in linear amplitude.

---

### `webrtc/src/components/Utils/VoiceEnhancement.ts`

**AudioContext sample rate pinned to 48 kHz** (line 33):

```ts
// Before — browser default (varies by OS; 44.1 kHz on some Linux systems)
const ctx = new AudioContext();

// After — matches RNNoise context, eliminates implicit resampling step
const ctx = new AudioContext({ sampleRate: 48000 });
```

Nyquist theorem: a 48,000 Hz sample rate can represent audio up to 24,000 Hz — the full human
hearing range. A mismatch between this context and the RNNoise context (always 48 kHz) would
insert a polyphase resampling filter, adding CPU overhead and potential aliasing near 22 kHz.

**High-pass filter raised** (line 42):

```ts
// Before
hpf.frequency.value = 85;   // ω₀ = 2π × 85/48000 ≈ 0.01112 rad/sample

// After
hpf.frequency.value = 110;  // ω₀ = 2π × 110/48000 ≈ 0.01440 rad/sample
```

`Q = 0.7 ≈ 1/√2` is the Butterworth coefficient — maximally flat passband, no resonance peak.
Male voice fundamentals start at ~85 Hz, but speech intelligibility is carried by harmonics above
200 Hz. Cutting at 110 Hz removes rumble without removing any meaningful speech content.

**Compressor attack and release** (lines 64–65):

```ts
// Before
compressor.attack.value = 0.003;   // 3 ms — engages mid-consonant burst
compressor.release.value = 0.25;   // 250 ms — too slow for syllabic rhythm

// After
compressor.attack.value = 0.008;   // 8 ms — consonant bursts (10–30 ms) pass first
compressor.release.value = 0.12;   // 120 ms — matches syllabic rate (~4–6 syllables/s)
```

Gain reduction follows the exponential envelope:
`G(t) = G_target × (1 - e^(-t/τ)) + G_initial × e^(-t/τ)`

At `τ = 3 ms`, the compressor reaches 63% of its target gain reduction in 3 ms — before a 10 ms
consonant burst ends. At `τ = 8 ms`, ~63% of the burst passes before half-depth is reached.
The release change (250 ms → 120 ms) matches the 167–250 ms gap between syllables, preventing
the gain state of one word from bleeding into the next.

**Make-up gain** (line 69):

```ts
// Before: 1.3×  = +2.28 dB  (20 × log₁₀(1.3))
// After:  1.55× = +3.80 dB  (20 × log₁₀(1.55))
```

With threshold −24 dB and ratio 3:1, a −12 dB input signal (12 dB above threshold) receives:
- Output above threshold: `12 / 3 = 4 dB` → output level = −20 dB
- Gain reduction applied: `−12 − (−20) = 8 dB`

Full compensation would need `10^(8/20) ≈ 2.51×`. We use 1.55× as a perceptual compromise —
full compensation would over-amplify quiet passages. 1.55× restores conversational loudness
without pumping up silences.

**Air high-shelf added** (after line 69):

```ts
const air = ctx.createBiquadFilter();
air.type = "highshelf";
air.frequency.value = 9000;
air.gain.value = 1;  // +1 dB = 10^(1/20) ≈ 1.122× amplitude above 9 kHz
```

Sibilant consonant energy (s, sh, f, th, z) is concentrated at 4–12 kHz. RNNoise's learned
spectral suppression floor attenuates this band alongside broadband noise because they overlap.
The +1 dB shelf partially restores what was removed. Beyond +2 dB at this frequency, audio
begins to sound artificially bright and fatiguing.

---

## What was not changed

- Function signatures for both utilities are unchanged — zero impact on the 6 call sites
- `VideoConference.tsx`, `Admin/VideoConference.tsx`, `DeviceSettingsDialog.tsx` — untouched
- Recovery system, peer connections, session state — untouched

## Deferred optimizations (separate task)

- **Dual AudioContext merge** — when both noise cancellation and voice enhancement are active,
  audio currently serializes through a MediaStream between two separate AudioContexts, adding
  ~10–15 ms of latency. Fixing this requires refactoring both utility signatures and all callers.
- **Speaker analyser AudioContext consolidation** — one AudioContext per peer is created for
  speaking detection; a single shared context would reduce overhead with multiple participants.
