import { parseConfig, type AiConfig, aiReady } from './ai'
const KEY = 'tessera.ai'
class AiPrefs {
  cfg = $state<AiConfig>(((): AiConfig => { try { return parseConfig(JSON.parse(localStorage.getItem(KEY) ?? 'null')) } catch { return parseConfig(null) } })())
  get ready() { return aiReady(this.cfg) }
  set(c: AiConfig) {
    this.cfg = parseConfig(c)
    try { localStorage.setItem(KEY, JSON.stringify(this.cfg)) } catch { /* private mode */ }
  }
}
export const aiPrefs = new AiPrefs()
