import { describe, expect, it } from 'vitest'
import { blurhashSize, decodeBlurhash } from './blurhash'

// The example from the reference implementation's README (4 x 3 components).
const SAMPLE = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'

describe('blurhash', () => {
  it('reads the size of a well-formed hash', () => expect(blurhashSize(SAMPLE)).toEqual({ x: 4, y: 3 }))
  it('refuses anything malformed', () => {
    for (const bad of [undefined, 42, '', 'short', SAMPLE.slice(0, -1), SAMPLE + 'a', 'LEHV6nWB2yk8pyo0adR*.7kCMdn"', 'x'.repeat(500)]) expect(blurhashSize(bad)).toBeUndefined()
  })
  it('decodes to opaque pixels of the asked size, capped at 64', () => {
    const px = decodeBlurhash(SAMPLE, 8, 6)!
    expect(px.length).toBe(8 * 6 * 4)
    for (let i = 3; i < px.length; i += 4) expect(px[i]).toBe(255)
    expect(decodeBlurhash(SAMPLE, 5000, 5000)!.length).toBe(64 * 64 * 4)
  })
  it('gives the average colour for a hash with only that colour', () => {
    // one component (size flag 0), max AC 0, DC colour #FF0000
    const dc = 0xff0000
    const enc = (v: number, n: number) => { const C = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~'; let s = ''; for (let i = n - 1; i >= 0; i--) s += C[Math.floor(v / 83 ** i) % 83]; return s }
    const px = decodeBlurhash('00' + enc(dc, 4), 2, 2)!
    expect([px[0], px[1], px[2]]).toEqual([255, 0, 0])
  })
  it('returns nothing for a malformed hash', () => expect(decodeBlurhash('nope')).toBeUndefined())
})
