import { describe, expect, it } from 'vitest'
import { cue } from './App'

const run = (o: object) => ({ id: 'abcdef1234', label: 'Online', short: 'd2cb0280', state: 'running', failed_jobs: [], expected_secs: 1610, overdue: false, ...o })
const net = (status: string) => ({ internet: { down: { status }, up: { status: 'ok' } }, relays: [], git: [] })
const board = (o: object) => ({ runners: [{ slot: 1, run: null }], queue: [], mains: [], ...o })

describe('cue', () => {
  it('says nothing when CI is healthy', () => {
    expect(cue({ ci_board: board({}), connection: net('slow') })).toBeNull()
    expect(cue(null)).toBeNull()
  })

  it('puts a failed main first and names a timeout in words', () => {
    const c = cue({
      ci_board: board({
        mains: [{ label: 'Online', short: 'd2cb0280', state: 'timed_out', run: run({ state: 'timed_out', failed_jobs: ['__ngit_ci_timeout__'] }) }],
        runners: [{ slot: 1, run: run({ overdue: true }) }],
      }),
      connection: net('down'),
    })
    expect(c).toMatchObject({ kind: 'failure', title: "Online's main failed CI", href: '#run-abcdef12' })
    expect(c!.detail).toContain('ran out of time')
  })

  it('flags an overdue run and blames a slow internet when there is one', () => {
    const c = cue({ ci_board: board({ runners: [{ slot: 1, run: run({ overdue: true }) }] }), connection: net('slow') })
    expect(c).toMatchObject({ kind: 'warning', href: '#run-abcdef12' })
    expect(c!.detail).toContain('internet is slow')
  })

  it('warns about the internet only while CI has work', () => {
    const busy = board({ queue: [run({ state: 'queued' })] })
    expect(cue({ ci_board: busy, connection: net('down') })).toMatchObject({ kind: 'failure', title: 'The internet is down', href: '#connection' })
    expect(cue({ ci_board: board({}), connection: net('down') })).toBeNull()
  })

  it('does not claim the internet is down when only a single relay times out', () => {
    const busy = board({ runners: [{ slot: 1, run: run({}) }] })
    const conn = {
      internet: { down: { status: 'ok' }, up: { status: 'ok' } },
      relays: [{ target: 'wss://relay.ngit.dev', status: 'ok' }, { target: 'wss://nos.lol', status: 'down' }],
      git: [{ target: 'https://relay.ngit.dev', status: 'ok' }],
    }
    const c = cue({ ci_board: busy, connection: conn })
    expect(c).toMatchObject({ kind: 'warning', title: '1 relay is down', href: '#connection' })
    expect(c!.detail).toContain('nos.lol')
  })
})
