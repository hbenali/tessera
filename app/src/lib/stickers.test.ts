import { describe, expect, it } from 'vitest'
import { parsePack, searchStickers, shortcodeFor, stickerContent, withSticker } from './stickers'

const img = (o: Record<string, unknown> = {}) => ({ url: 'mxc://a.org/abc', ...o })

describe('parsePack', () => {
  it('reads stickers with their size and type', () => {
    const p = parsePack({ pack: { display_name: 'Cats' }, images: { purr: img({ body: 'Purring', info: { w: 128, h: 64, mimetype: 'image/png', size: 900 } }) } }, 'p1', 'x')!
    expect(p).toMatchObject({ id: 'p1', name: 'Cats' })
    expect(p.stickers[0]).toEqual({ shortcode: 'purr', mxc: 'mxc://a.org/abc', body: 'Purring', info: { w: 128, h: 64, mimetype: 'image/png', size: 900 } })
  })
  it('falls back to the shortcode for a body and to the given name', () => {
    const p = parsePack({ images: { wave: img() } }, 'p', 'Room pack')!
    expect(p.name).toBe('Room pack')
    expect(p.stickers[0].body).toBe('wave')
  })
  it('leaves out emoji-only images and packs, and keeps an image marked for stickers in an emoji pack', () => {
    expect(parsePack({ pack: { usage: ['emoticon'] }, images: { a: img() } }, 'p', 'n')).toBeUndefined()
    const p = parsePack({ pack: { usage: ['emoticon'] }, images: { a: img(), b: img({ usage: ['sticker'] }) } }, 'p', 'n')!
    expect(p.stickers.map((s) => s.shortcode)).toEqual(['b'])
    expect(parsePack({ pack: { usage: ['sticker'] }, images: { a: img({ usage: ['emoticon'] }) } }, 'p', 'n')).toBeUndefined()
  })
  it('drops images whose address is not an mxc:// one, and bad sizes and types', () => {
    const p = parsePack({ images: { a: img({ url: 'https://evil.example/x.png' }), b: img({ url: 'mxc://a.org/../x' }), c: img({ info: { w: -1, h: 1e9, mimetype: 'text/html', size: 'big' } }) } }, 'p', 'n')!
    expect(p.stickers.map((s) => s.shortcode)).toEqual(['c'])
    expect(p.stickers[0].info).toEqual({ w: undefined, h: undefined, mimetype: undefined, size: undefined })
  })
  it('refuses what is not a pack, and bounds a huge one', () => {
    for (const v of [null, undefined, 'x', {}, { images: 'x' }, { images: {} }]) expect(parsePack(v, 'p', 'n')).toBeUndefined()
    const images = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => ['s' + i, img()]))
    expect(parsePack({ images }, 'p', 'n')!.stickers).toHaveLength(300)
  })
})

describe('stickerContent', () => {
  it('is an m.sticker body with only the sizes that are known', () => {
    expect(stickerContent({ shortcode: 'a', mxc: 'mxc://a.org/b', body: 'A', info: { w: 10, h: undefined, mimetype: 'image/gif' } })).toEqual({ body: 'A', url: 'mxc://a.org/b', info: { w: 10, mimetype: 'image/gif' } })
  })
})

describe('withSticker', () => {
  it('adds to my pack, keeping the rest, and replaces one with the same shortcode', () => {
    const one = withSticker(undefined, 'a', 'mxc://a.org/1', { w: 5 })
    expect(one).toMatchObject({ pack: { display_name: 'My stickers' }, images: { a: { url: 'mxc://a.org/1', usage: ['sticker'] } } })
    const two = withSticker({ ...one, extra: 1 }, 'b', 'mxc://a.org/2', {}) as { images: Record<string, unknown>; extra: number }
    expect(Object.keys(two.images)).toEqual(['a', 'b'])
    expect(two.extra).toBe(1)
    expect((withSticker(two, 'a', 'mxc://a.org/3', {}) as { images: { a: { url: string } } }).images.a.url).toBe('mxc://a.org/3')
  })
})

describe('shortcodeFor', () => {
  it('makes a safe unique shortcode from a file name', () => {
    expect(shortcodeFor('My Cat (1).png', [])).toBe('My_Cat_1')
    expect(shortcodeFor('cat.png', ['cat', 'cat_2'])).toBe('cat_3')
    expect(shortcodeFor('日本語.png', [])).toBe('sticker')
  })
})

describe('searchStickers', () => {
  const packs = [{ id: 'p', name: 'Cats', stickers: [{ shortcode: 'purr', mxc: 'mxc://a/b', body: 'Purring', info: {} }, { shortcode: 'nap', mxc: 'mxc://a/c', body: 'Sleeping', info: {} }] }]
  it('finds by shortcode or text, and drops empty packs', () => {
    expect(searchStickers(packs, 'PURR')[0].stickers).toHaveLength(1)
    expect(searchStickers(packs, 'sleep')[0].stickers[0].shortcode).toBe('nap')
    expect(searchStickers(packs, 'dog')).toEqual([])
    expect(searchStickers(packs, '  ')).toHaveLength(1)
  })
})
