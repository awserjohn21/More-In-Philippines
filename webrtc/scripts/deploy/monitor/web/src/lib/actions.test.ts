import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { authHeader, nip98, signerRole } from './actions'

describe('signerRole', () => {
  const m = { Online: ['me', 'you'], Offline: ['you'] }
  it('names what the key may act on', () => {
    expect(signerRole('you', m)).toEqual(['success', 'Maintainer'])
    expect(signerRole('me', m)).toEqual(['success', 'Maintainer of Online'])
    expect(signerRole('them', m)).toEqual(['warning', 'Not a maintainer'])
  })
  it('waits while a list has not been read, unless the key is already on another', () => {
    expect(signerRole('them', { Online: null, Offline: ['you'] })).toEqual(['neutral', 'Checking…'])
    expect(signerRole('you', { Online: null, Offline: ['you'] })).toEqual(['success', 'Maintainer of Offline'])
    expect(signerRole('you', undefined)).toEqual(['neutral', 'Checking…'])
  })
})

describe('nip98', () => {
  it('signs the exact URL, the method and the body hash', () => {
    const body = JSON.stringify({ sha: 'a'.repeat(40), skip_ci: false })
    const t = nip98('http://192.168.1.90:8788/api/actions/deploy-test', body, 1_700_000_000_500)
    expect(t.kind).toBe(27235)
    expect(t.created_at).toBe(1_700_000_000)
    expect(t.tags).toEqual([
      ['u', 'http://192.168.1.90:8788/api/actions/deploy-test'],
      ['method', 'POST'],
      ['payload', createHash('sha256').update(body).digest('hex')],
    ])
  })
})

describe('authHeader', () => {
  it('is base64 of the event JSON, UTF-8 safe', () => {
    const ev = { kind: 27235, created_at: 1, content: 'é', tags: [], id: 'i', pubkey: 'p', sig: 's' }
    const h = authHeader(ev)
    expect(h.startsWith('Nostr ')).toBe(true)
    expect(JSON.parse(Buffer.from(h.slice(6), 'base64').toString('utf8'))).toEqual(ev)
  })
})