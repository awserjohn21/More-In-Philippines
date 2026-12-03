import { describe, expect, it } from 'vitest'
import { ago, dur, mbps, msText, npub, shortNpub, wght } from './format'

describe('wght', () => {
  it('maps progress onto the 300 to 1000 weight axis and clamps the ends', () => {
    expect(wght(0)).toBe(300)
    expect(wght(0.5)).toBe(650)
    expect(wght(1)).toBe(1000)
    expect(wght(-1)).toBe(300)
    expect(wght(3)).toBe(1000)
    expect(wght(NaN)).toBe(300)
  })
})

describe('dur', () => {
  it('reads as hours, minutes and seconds', () => {
    expect(dur(13)).toBe('13s')
    expect(dur(29 * 60 + 3)).toBe('29m 3s')
    expect(dur(3600 + 4 * 60)).toBe('1h 4m')
    expect(dur(null)).toBe('—')
    expect(dur(-5)).toBe('0s')
  })
})

describe('ago', () => {
  const now = Date.parse('2026-11-25T10:00:00Z')
  it('counts back from now', () => {
    expect(ago('2026-11-25T09:59:30Z', now)).toBe('just now')
    expect(ago('2026-11-25T09:55:00Z', now)).toBe('5 min ago')
    expect(ago('2026-11-25T07:00:00Z', now)).toBe('3 h ago')
    expect(ago('2026-11-22T10:00:00Z', now)).toBe('3 d ago')
    expect(ago(null, now)).toBe('')
  })
})

describe('connection numbers', () => {
  it('rounds speeds by size', () => {
    expect(mbps(79.7)).toBe('80')
    expect(mbps(5.25)).toBe('5.3')
    expect(mbps(0.456)).toBe('0.46')
    expect(mbps(null)).toBe('—')
  })
  it('switches to seconds past a second', () => {
    expect(msText(114)).toBe('114 ms')
    expect(msText(1500)).toBe('1.5 s')
  })
})

describe('shortNpub', () => {
  it('writes a hex public key as the npub people recognise', () => {
    expect(npub('e60afe59c1baae207049beac29389cf47e4b0ce40cf90903577d307d6e722827')).toBe('npub1uc90ukwph2hzquzfh6kzjwyu73lykr8ypnusjq6h05c86mnj9qnskfwnwu')
  })

  it('shortens a bare npub and leaves names alone', () => {
    const n = 'npub1uc90ukwph2hzquzfh6kzjwyu73lykr8ypnusjq6h05c86mnj9qnskfwnwu'
    expect(shortNpub(n)).toBe('npub1uc90u…wnwu')
    expect(shortNpub('teammate-a')).toBe('teammate-a')
  })
})