// The payload hash a signed button press carries. crypto.subtle exists only on HTTPS or
// localhost, and the monitor is plain http on the LAN, so it is computed here; a wrong hash
// makes every press fail with "The signature is for a different request".

const ror = (x: number, n: number) => (x >>> n) | (x << (32 - n))
const PRIMES = (() => { const p: number[] = []; for (let n = 2; p.length < 64; n++) if (p.every((q) => n % q)) p.push(n); return p })()
const K = PRIMES.map((p) => ((Math.cbrt(p) % 1) * 2 ** 32) | 0)
const H0 = PRIMES.slice(0, 8).map((p) => ((Math.sqrt(p) % 1) * 2 ** 32) | 0)

export function sha256hex(text: string): string {
  const bytes = new TextEncoder().encode(text), len = bytes.length
  const buf = new Uint8Array(((len + 9 + 63) >> 6) << 6)
  buf.set(bytes)
  buf[len] = 0x80
  const dv = new DataView(buf.buffer)
  dv.setUint32(buf.length - 8, Math.floor(len / 2 ** 29))
  dv.setUint32(buf.length - 4, (len * 8) >>> 0)
  const H = H0.slice(), W = new Int32Array(64)
  for (let o = 0; o < buf.length; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getInt32(o + i * 4)
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2]
      W[i] = (W[i - 16] + (ror(a, 7) ^ ror(a, 18) ^ (a >>> 3)) + W[i - 7] + (ror(b, 17) ^ ror(b, 19) ^ (b >>> 10))) | 0
    }
    let [a, b, c, d, e, f, g, h] = H
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0
      const t2 = ((ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0
    }
    ;[a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) | 0 })
  }
  return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('')
}
