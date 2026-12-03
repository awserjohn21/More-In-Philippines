import { describe, expect, it } from 'vitest'
import { toTheme } from './App'

describe('toTheme', () => {
  it('keeps Miku and moves every retired or missing theme to Christmas', () => {
    expect(toTheme('miku')).toBe('miku')
    for (const t of ['auto', 'light', 'dark', 'vanguard', null]) expect(toTheme(t)).toBe('christmas')
  })
})
