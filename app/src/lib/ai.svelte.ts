import { parseConfig, type AiConfig, aiReady } from './ai'
const KEY = 'tessera.ai'
const SUGGEST = 'tessera.ai.suggest'
class AiPrefs {
  cfg = $state<AiConfig>(((): AiConfig => { try { return parseConfig(JSON.parse(localStorage.getItem(KEY) ?? 'null')) } catch { return parseConfig(null) } })())
  // Reply suggestions send the latest messages of a conversation to the endpoint on their own, so they have their own switch
  // (off) and, for encrypted rooms, a second one (off).
  suggest = $state<{ on: boolean; enc: boolean }>(((): { on: boolean; enc: boolean } => { try { const o = JSON.parse(localStorage.getItem(SUGGEST) ?? 'null'); return { on: o?.on === true, enc: o?.enc === true } } catch { return { on: false, enc: false } } })())
  setSuggest(v: { on: boolean; enc: boolean }) {
    this.suggest = { on: v.on, enc: v.on && v.enc } // turning it off forgets the encrypted-rooms consent
    try { localStorage.setItem(SUGGEST, JSON.stringify(this.suggest)) } catch { /* private mode */ }
  }
  get ready() { return aiReady(this.cfg) }
  set(c: AiConfig) {
    this.cfg = parseConfig(c)
    try { localStorage.setItem(KEY, JSON.stringify(this.cfg)) } catch { /* private mode */ }
  }
}
export const aiPrefs = new AiPrefs()
