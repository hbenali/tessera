import { beforeEach, describe, expect, it } from 'vitest'
import { aiPrefs } from './ai.svelte'

describe('reply suggestion switches', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    ;(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() }
    aiPrefs.setSuggest({ on: false, enc: false })
  })
  it('are off by default', () => { expect(aiPrefs.suggest).toEqual({ on: false, enc: false }); expect(localStorage.getItem('tessera.ai.suggest')).toBe('{"on":false,"enc":false}') })
  it('keep what was set', () => { aiPrefs.setSuggest({ on: true, enc: true }); expect(JSON.parse(localStorage.getItem('tessera.ai.suggest')!)).toEqual({ on: true, enc: true }) })
  it('turning suggestions off forgets the encrypted-rooms consent, so it is not back when they are turned on again', () => {
    aiPrefs.setSuggest({ on: true, enc: true })
    aiPrefs.setSuggest({ on: false, enc: true })
    aiPrefs.setSuggest({ on: true, enc: aiPrefs.suggest.enc })
    expect(aiPrefs.suggest).toEqual({ on: true, enc: false })
  })
  it('the encrypted switch alone does nothing', () => { aiPrefs.setSuggest({ on: false, enc: true }); expect(aiPrefs.suggest.enc).toBe(false) })
})
