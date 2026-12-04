import { describe, expect, it } from 'vitest'
import { SONGS, schedule, songLength, words } from './songs'

describe('songs', () => {
  it('gives every syllable exactly one note', () => {
    for (const s of Object.values(SONGS)) s.lines.forEach((l) => expect(words(l.text).length).toBe(l.notes.length))
  })
  it('schedules syllables in order and ends at the song length', () => {
    for (const id of Object.keys(SONGS) as (keyof typeof SONGS)[]) {
      const ev = schedule(id)
      for (let i = 1; i < ev.length; i++) expect(ev[i].at).toBeGreaterThan(ev[i - 1].at)
      const last = ev[ev.length - 1]
      expect(last.at + last.dur).toBeCloseTo(songLength(id), 5)
    }
  })
  it('splits lyrics into sung syllables, keeping word breaks for display', () => {
    expect(words('Sa may ba|hay')).toEqual([{ syl: 'Sa', end: true }, { syl: 'may', end: true }, { syl: 'ba', end: false }, { syl: 'hay', end: true }])
    expect(words('pag-|i|big').map((w) => w.syl).join('')).toBe('pag-ibig')
  })
})