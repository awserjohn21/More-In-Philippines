// Every sound the monitor makes, all synthesized on the fly (no audio files, nothing licensed): the
// success and failure chimes, the figures' squeaks when poked, the gift popping, and the songs
// (carolers with a tambourine and a tin-can drum; Miku with a bright lead and a beat). Sound is off
// until the speaker button in the top bar is turned on; browsers also need one click on the page.
import { SONGS, schedule, type SongId } from '../scene/songs'

let ctx: AudioContext | null = null
function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
    return ctx
  } catch { return null }
}
// Browsers keep audio suspended until a gesture; the first click anywhere wakes it.
if (typeof addEventListener === 'function') addEventListener('pointerdown', () => { if (ctx && ctx.state === 'suspended') void ctx.resume() }, { capture: true })

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)

function tone(a: AudioContext, out: AudioNode, type: OscillatorType, f0: number, f1: number, at: number, len: number, vol: number) {
  const o = a.createOscillator(), g = a.createGain()
  o.type = type
  o.frequency.setValueAtTime(f0, at); o.frequency.exponentialRampToValueAtTime(f1, at + len)
  g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + len)
  o.connect(g).connect(out)
  o.start(at); o.stop(at + len + 0.05)
}

function noise(a: AudioContext, out: AudioNode, at: number, len: number, freq: number, vol: number) {
  const buf = a.createBuffer(1, Math.max(1, Math.floor(a.sampleRate * len)), a.sampleRate), d = buf.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3)
  const s = a.createBufferSource(), hp = a.createBiquadFilter(), g = a.createGain()
  s.buffer = buf; hp.type = 'highpass'; hp.frequency.value = freq; g.gain.value = vol
  s.connect(hp).connect(g).connect(out); s.start(at)
}

export function chime(kind: string) {
  if (kind !== 'success' && kind !== 'failure' && kind !== 'warning') return
  const a = audio(); if (!a) return
  const t = a.currentTime + 0.02
  if (kind === 'success') {
    ;[1046.5, 1318.5, 1568, 2093].forEach((f, i) => tone(a, a.destination, 'triangle', f, f, t + i * 0.11, 0.5, 0.18))
    for (let i = 0; i < 6; i++) noise(a, a.destination, t + i * 0.09, 0.12, 6000, 0.25)
  } else {
    tone(a, a.destination, 'sawtooth', 220, 180, t, 0.35, 0.12)
    tone(a, a.destination, 'sawtooth', 180, 130, t + 0.38, 0.55, 0.12)
  }
}

// Short sounds for things the figures do: a jolly "ho-ho" for him, a high chirp for her, the gift's pop.
export function sfx(name: 'poke-jmc' | 'poke-miku' | 'pop' | 'pat') {
  const a = audio(); if (!a) return
  const t = a.currentTime + 0.01, out = a.destination
  if (name === 'poke-jmc') { tone(a, out, 'triangle', 196, 180, t, 0.16, 0.25); tone(a, out, 'triangle', 220, 196, t + 0.2, 0.2, 0.25) }
  if (name === 'poke-miku') { tone(a, out, 'square', 1318, 1760, t, 0.09, 0.08); tone(a, out, 'square', 1760, 2093, t + 0.1, 0.12, 0.08) }
  if (name === 'pop') { noise(a, out, t, 0.08, 1500, 0.4); [1568, 2093, 2637].forEach((f, i) => tone(a, out, 'triangle', f, f, t + 0.06 + i * 0.07, 0.35, 0.12)) }
  if (name === 'pat') tone(a, out, 'sine', 160, 90, t, 0.12, 0.3)
}

// Schedules the whole song at once; stop() fades it out if the figure is interrupted or unmounted.
export function playSong(id: SongId): () => void {
  const a = audio(); if (!a) return () => {}
  const s = SONGS[id], beat = 60 / s.bpm, t0 = a.currentTime + 0.08
  const master = a.createGain(); master.gain.value = 0.32; master.connect(a.destination)
  const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = s.voice === 'miku' ? 3600 : 2000; lp.connect(master)
  const ev = schedule(id)
  for (const e of ev) {
    const voices: [number, OscillatorType, number][] = s.voice === 'miku' ? [[e.midi, 'square', 0.1], [e.midi + 12, 'triangle', 0.05]]
      : [[e.midi, 'triangle', 0.13], [e.midi, 'sine', 0.1], [e.midi - 12, 'sine', 0.07]]
    for (const [m, type, vol] of voices) {
      const o = a.createOscillator(), g = a.createGain(), vib = a.createOscillator(), depth = a.createGain()
      o.type = type; o.frequency.value = hz(m); o.detune.value = type === 'triangle' ? 7 : -5
      vib.frequency.value = s.voice === 'miku' ? 6.5 : 5.2; depth.gain.value = s.voice === 'miku' ? 18 : 10
      vib.connect(depth).connect(o.detune)
      const at = t0 + e.at, end = at + e.dur * 0.95
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol, at + 0.04)
      g.gain.setValueAtTime(vol, Math.max(at + 0.05, end - 0.06)); g.gain.exponentialRampToValueAtTime(0.0001, end)
      o.connect(g).connect(lp); o.start(at); o.stop(end + 0.05); vib.start(at); vib.stop(end + 0.05)
    }
  }
  const last = ev[ev.length - 1], beats = Math.ceil((last.at + last.dur) / beat)
  for (let b = 0; b < beats; b++) {
    const at = t0 + b * beat
    if (s.voice === 'carolers') {
      // Gentle ballad tambourine brush and soft sleigh-bell chime on strong beats.
      noise(a, master, at, 0.07, 7200, b % 2 ? 0.14 : 0.24)
      if (b % 2 === 0) tone(a, master, 'sine', 1568, 1568, at, 0.35, 0.06)
    } else {
      tone(a, master, 'sine', 140, 50, at, 0.18, 0.55)
      noise(a, master, at + beat / 2, 0.04, 9000, 0.25)
    }
  }
  return () => { master.gain.setTargetAtTime(0, a.currentTime, 0.08); setTimeout(() => master.disconnect(), 600) }
}
