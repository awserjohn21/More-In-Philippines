import { describe, expect, it } from 'vitest'
import { allRuns, deployText, retryable, runTitle, serverKind, serverWord, sortWarnings } from './kinds'

describe('runs', () => {
  it('names a run by what started it', () => {
    expect(runTitle({ pr: { title: 'Fix chat' } })).toBe('Fix chat')
    expect(runTitle({ trigger: 'push', branch: 'main' })).toBe('Push to main')
    expect(runTitle({ trigger: 'manual', branch: 'main' })).toBe('Re-run of main')
  })
  it('retries only a finished run that did not pass', () => {
    expect(retryable({ finished_at: 'x', state: 'failure' })).toBe(true)
    expect(retryable({ finished_at: 'x', state: 'success' })).toBe(false)
    expect(retryable({ state: 'failure' })).toBe(false)
  })
  it('lists running, queued and recent runs once each', () => {
    const a = { id: 'a' }, b = { id: 'b' }
    const board = { runners: [{ run: a }, { run: null }], queue: [b], recent: [a, b, { id: 'c' }] }
    expect(allRuns(board).map((r) => r.id)).toEqual(['a', 'b', 'c'])
    expect(allRuns(undefined)).toEqual([])
  })
})

describe('servers', () => {
  it('reads a server status as a word and a colour', () => {
    expect(serverKind({ status: { level: 'error', key: 'x' } })).toBe('failure')
    expect(serverWord({ status: { level: 'error', key: 'x' } })).toBe('Not answering')
    expect(serverKind({ status: { level: 'ok', key: 'deploying' } })).toBe('info')
    expect(serverWord({ status: { level: 'ok', key: 'live' } })).toBe('Live')
  })
  it('says what a deploy did', () => {
    expect(deployText({ env: 'production', result: 'seen', label: 'v1' })).toBe('Production now runs v1')
    expect(deployText({ env: 'test', result: 'deployed', short: 'abc' })).toBe('Deployed abc to the test server')
  })
})

describe('warnings', () => {
  it('puts errors first', () => {
    const out = sortWarnings([{ level: 'info', text: 'i' }, { level: 'error', text: 'e' }, { level: 'warn', text: 'w' }])
    expect(out.map((w) => w.level)).toEqual(['error', 'warn', 'info'])
  })
})
