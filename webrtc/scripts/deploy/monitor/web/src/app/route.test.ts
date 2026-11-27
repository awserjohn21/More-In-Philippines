import { describe, expect, it } from 'vitest'
import { route } from './App'

describe('route', () => {
  it('keeps the repository filter when a run is picked', () => {
    expect(route('run-5bf1a7b1-online')).toEqual({ tab: 'ci', filter: 'Online', run: '5bf1a7b1' })
    expect(route('run-989fb636-offline')).toEqual({ tab: 'ci', filter: 'Offline', run: '989fb636' })
    expect(route('run-5bf1a7b1')).toEqual({ tab: 'ci', filter: 'all', run: '5bf1a7b1' })
  })
})
