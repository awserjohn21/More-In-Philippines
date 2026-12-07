import { describe, expect, it } from 'vitest'
import { prodCommands } from './acts'

describe('prodCommands', () => {
  it('returns cached and uncached production deploy commands for a commit', () => {
    const sha = 'fe5fa0dda4f0fd501a7102144c6ce5dc1ede3089'
    expect(prodCommands(sha)).toEqual({
      cached: 'GITWORKSHOP_CACHE=$HOME/.cache/gitworkshop-mirror webrtc/scripts/deploy/deploy-production.sh ' + sha,
      uncached: 'webrtc/scripts/deploy/deploy-production.sh ' + sha,
    })
  })
})
