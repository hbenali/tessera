import { describe, expect, it } from 'vitest'
import { giphyUrl, parseGifs, readGifPrefs, searchUrl } from './gif'

const g = (o: Record<string, unknown> = {}) => ({ id: 'abc123', title: 'wave', images: { fixed_height: { url: 'https://media2.giphy.com/media/abc/200.gif', width: '356', height: '200' }, fixed_height_small: { url: 'https://media2.giphy.com/media/abc/100.gif' } }, ...o })

describe('giphyUrl', () => {
  it('takes https Giphy media only', () => {
    expect(giphyUrl('https://media0.giphy.com/media/x/200.gif')).toBeTruthy()
    expect(giphyUrl('https://i.giphy.com/x.gif')).toBeTruthy()
    for (const v of ['http://media0.giphy.com/x.gif', 'https://giphy.com.evil.example/x.gif', 'https://evil.example/giphy.com/x.gif', 'https://u:p@media0.giphy.com/x.gif', 'javascript:x', 5, undefined]) expect(giphyUrl(v)).toBeUndefined()
  })
})

describe('parseGifs', () => {
  it('reads the address, preview and size', () => {
    expect(parseGifs({ data: [g()] })).toEqual([{ id: 'abc123', title: 'wave', preview: 'https://media2.giphy.com/media/abc/100.gif', url: 'https://media2.giphy.com/media/abc/200.gif', w: 356, h: 200 }])
  })
  it('drops entries with another host or a bad id, and bounds the list', () => {
    const evil = g({ images: { fixed_height: { url: 'https://evil.example/x.gif' }, fixed_height_small: { url: 'https://evil.example/y.gif' } } })
    expect(parseGifs({ data: [evil, g({ id: '../x' }), null, 'x'] })).toEqual([])
    expect(parseGifs({ data: Array.from({ length: 200 }, () => g()) })).toHaveLength(50)
    expect(parseGifs(null)).toEqual([])
  })
})

describe('readGifPrefs', () => {
  it('is off unless on with a plausible key', () => {
    expect(readGifPrefs(null)).toEqual({ on: false, key: '' })
    expect(readGifPrefs('{nope')).toEqual({ on: false, key: '' })
    expect(readGifPrefs(JSON.stringify({ on: true, key: '' }))).toEqual({ on: false, key: '' })
    expect(readGifPrefs(JSON.stringify({ on: true, key: 'abcdEFGH1234' }))).toEqual({ on: true, key: 'abcdEFGH1234' })
    expect(readGifPrefs(JSON.stringify({ on: true, key: 'has space and &' }))).toEqual({ on: false, key: '' })
  })
})

describe('searchUrl', () => {
  it('searches with a query, or shows what is trending without one', () => {
    const s = new URL(searchUrl('KEY12345', ' cats '))
    expect(s.pathname).toBe('/v1/gifs/search')
    expect(s.searchParams.get('q')).toBe('cats')
    expect(s.searchParams.get('api_key')).toBe('KEY12345')
    expect(new URL(searchUrl('KEY12345', '')).pathname).toBe('/v1/gifs/trending')
  })
})
