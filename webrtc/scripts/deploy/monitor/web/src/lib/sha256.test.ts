import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { sha256hex } from './sha256'

describe('sha256hex', () => {
  it('matches node for the bodies the buttons send', () => {
    for (const body of ['', '{}', JSON.stringify({ sha: 'a'.repeat(40), skip_ci: false }), 'é'.repeat(100), 'x'.repeat(1000)]) {
      expect(sha256hex(body)).toBe(createHash('sha256').update(body).digest('hex'))
    }
  })
})
