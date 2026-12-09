import { describe, expect, it } from 'vitest'
import { prodCommands, publishCommands } from './acts'

describe('prodCommands', () => {
  it('returns cached and uncached production deploy commands for a commit', () => {
    const sha = 'fe5fa0dda4f0fd501a7102144c6ce5dc1ede3089'
    expect(prodCommands(sha)).toEqual({
      cached: 'GITWORKSHOP_CACHE=$HOME/.cache/gitworkshop-mirror webrtc/scripts/deploy/deploy-production.sh ' + sha,
      uncached: 'webrtc/scripts/deploy/deploy-production.sh ' + sha,
    })
  })
})

describe('publishCommands', () => {
  it('names the version without its v, with and without the mirror cache', () => {
    expect(publishCommands('0.9.15')).toEqual({
      cached: 'GITWORKSHOP_CACHE=$HOME/.cache/gitworkshop-mirror webrtc/scripts/standard-setup/publish-images.sh 0.9.15',
      uncached: 'webrtc/scripts/standard-setup/publish-images.sh 0.9.15',
    })
  })
})
