// The songs the figures sing, with lyrics shown karaoke-style beside them. Jose Mari Chan carols
// "Sa May Bahay ang Aming Bati", the traditional Filipino house-to-house carol (public domain), at
// the panel as if it were the house's door; Miku sings an original song. The melodies are written
// here in the carol's style, not transcribed: swap a line's notes to change the tune.
export type Line = { text: string; notes: [midi: number, beats: number][] }
export type Song = { bpm: number; lines: Line[]; voice: 'carolers' | 'miku' }

export const SONGS = {
  carol: {
    bpm: 96, voice: 'carolers',
    lines: [
      { text: 'When|ev|er I see builds turn|ing green', notes: [[64, .5], [67, .5], [72, .5], [71, .5], [69, .5], [67, .5], [64, .5], [67, .5], [69, 1.5]] },
      { text: 'And ev|ery test pass|es so clean', notes: [[62, .5], [65, .5], [69, .5], [67, .5], [65, .5], [64, .5], [62, .5], [67, 1.5]] },
      { text: 'Let love and warm de|ploys fill the night', notes: [[64, .5], [67, .5], [72, .5], [74, .5], [76, .5], [74, .5], [72, .5], [69, .5], [71, 1.5]] },
      { text: 'With Christ|mas cheer and green CI light', notes: [[72, .5], [71, .5], [69, .5], [67, .5], [65, .5], [64, .5], [62, .5], [60, 2]] },
      { text: 'Mer|ry Christ|mas from dev-1 to you!', notes: [[67, .5], [69, .5], [71, .5], [72, .75], [69, .5], [67, .5], [69, .5], [72, 2]] },
    ],
  },
  miku: {
    bpm: 132, voice: 'miku',
    lines: [
      { text: 'Mer|ry Christ|mas, all the tests are green', notes: [[72, .5], [72, .5], [74, .5], [76, .5], [79, .5], [76, .5], [74, .5], [72, .5], [74, 1.5]] },
      { text: 'Snow is fall|ing on the build ma|chine', notes: [[69, .5], [69, .5], [71, .5], [72, .5], [74, .5], [72, .5], [71, .5], [69, .5], [67, 1.5]] },
      { text: 'Ring the bells, the de|ploy is done', notes: [[72, .5], [74, .5], [76, 1], [76, .5], [77, .5], [79, .5], [77, .5], [76, 1.5]] },
      { text: 'Mi|ku sings for ev|ery|one!', notes: [[79, .5], [77, .5], [76, .5], [74, .5], [76, .5], [74, .5], [72, 2]] },
    ],
  },
} satisfies Record<string, Song>
export type SongId = keyof typeof SONGS

const GAP = 0.5 // beats of breath between lines

// "ba|hay" is two sung syllables of one word ("|" because Tagalog has real hyphens, as in pag-ibig);
// end marks the last syllable of a word.
export function words(text: string): { syl: string; end: boolean }[] {
  return text.split(' ').flatMap((w) => { const p = w.split('|'); return p.map((syl, i) => ({ syl, end: i === p.length - 1 })) })
}
export const plain = (text: string) => text.replace(/\|/g, '')

export type Event = { line: number; idx: number; at: number; dur: number; midi: number }
export function schedule(id: SongId): Event[] {
  const s: Song = SONGS[id], beat = 60 / s.bpm, out: Event[] = []
  let at = 0
  s.lines.forEach((l, line) => {
    l.notes.forEach(([midi, beats], idx) => { out.push({ line, idx, at, dur: beats * beat, midi }); at += beats * beat })
    if (line < s.lines.length - 1) at += GAP * beat
  })
  return out
}
export const songLength = (id: SongId) => { const e = schedule(id); const l = e[e.length - 1]; return l.at + l.dur }