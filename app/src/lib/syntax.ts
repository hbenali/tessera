// Colour for code blocks: a small tokenizer for the common languages, kept in the repo instead of a highlighting
// library. It only splits the text into pieces with a kind; the page builds them as text nodes, never as HTML, so a
// message cannot inject anything through it. Unknown or missing languages get a generic pass (C-style and # comments,
// strings, numbers, and the keywords most languages share). Very long code is left plain.

export type Kind = 'kw' | 'str' | 'com' | 'num' | 'lit'
export interface Tok { v: string; k?: Kind }

type Lang = 'js' | 'python' | 'bash' | 'c' | 'go' | 'rust' | 'java' | 'sql' | 'yaml' | 'json' | 'css'
const ALIAS: Record<string, Lang> = {
  js: 'js', javascript: 'js', ts: 'js', typescript: 'js', jsx: 'js', tsx: 'js', mjs: 'js',
  py: 'python', python: 'python', sh: 'bash', bash: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
  c: 'c', h: 'c', cpp: 'c', 'c++': 'c', cs: 'c', csharp: 'c', go: 'go', golang: 'go', rs: 'rust', rust: 'rust',
  java: 'java', kotlin: 'java', kt: 'java', scala: 'java', sql: 'sql', yaml: 'yaml', yml: 'yaml', toml: 'yaml', json: 'json', css: 'css', scss: 'css',
}
export const languageOf = (cls: string | null | undefined): Lang | undefined => ALIAS[/(?:^|\s)language-([\w+#-]{1,20})/.exec(cls ?? '')?.[1]?.toLowerCase() ?? '']

const words = (s: string) => new Set(s.split(' '))
const KW: Record<Lang | 'any', Set<string>> = {
  js: words('const let var function return if else for while do switch case break continue new class extends import export from default async await try catch finally throw typeof instanceof in of yield this super interface type enum implements as delete void static get set'),
  python: words('def return if elif else for while in not and or is import from as class try except finally raise with lambda yield pass break continue global nonlocal async await del assert'),
  bash: words('if then else elif fi for while until do done case esac function in return export local readonly echo exit set unset source'),
  c: words('int char float double void long short unsigned signed struct union enum typedef const static extern return if else for while do switch case break continue sizeof goto include define class public private protected namespace using new delete virtual template auto bool'),
  go: words('package import func return if else for range switch case default break continue go defer select chan map struct interface type var const fallthrough goto'),
  rust: words('fn let mut const static struct enum impl trait pub use mod crate self super return if else for while loop match break continue as in ref move async await where type unsafe dyn'),
  java: words('public private protected class interface extends implements return if else for while do switch case break continue new static final void int long double float boolean char byte short try catch finally throw throws import package this super abstract synchronized var val fun when object'),
  sql: words('select from where and or not insert into values update set delete create table drop alter index join left right inner outer on group by order having limit offset as distinct union all null is in like between case when then else end primary key foreign references default'),
  yaml: new Set(),
  json: new Set(),
  css: words('important media import from to'),
  any: words('const let var function func fn def return if else elif for while do switch case break continue class import from export new try catch except finally throw raise struct enum type interface public private static async await match in'),
}
const LIT = words('true false null undefined nil None True False NULL nullptr')

const STR = String.raw`"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'`
const TPL = String.raw`\x60(?:[^\x60\\]|\\.)*\x60`
const NUM = String.raw`\b(?:0x[\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b`
const C_COM = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`
const HASH = String.raw`#[^\n]*`
const COMMENT: Record<Lang | 'any', string> = {
  js: C_COM, c: C_COM, go: C_COM, rust: C_COM, java: C_COM, css: String.raw`\/\*[\s\S]*?(?:\*\/|$)`, json: '(?!)',
  python: HASH, bash: String.raw`(?:^|(?<=\s))#[^\n]*`, yaml: HASH, sql: String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, any: `${C_COM}|(?:^|(?<=\\s))#[^\\n]*`,
}
const MAX = 20_000

export function syntax(code: string, lang?: string): Tok[] {
  if (code.length > MAX) return [{ v: code }]
  const l: Lang | 'any' = (lang && ALIAS[lang.toLowerCase()]) || 'any'
  const strings = l === 'js' ? `${TPL}|${STR}` : STR
  const re = new RegExp(`(${COMMENT[l]})|(${strings})|(${NUM})|([A-Za-z_][\\w$]*)`, 'gm')
  const out: Tok[] = []
  let at = 0
  const push = (v: string, k?: Kind) => {
    if (!v) return
    const last = out[out.length - 1]
    if (!k && last && !last.k) last.v += v
    else out.push(k ? { v, k } : { v })
  }
  const kw = KW[l]
  for (let m = re.exec(code); m; m = re.exec(code)) {
    if (m[0] === '') { re.lastIndex++; continue }
    const [all, com, str, num, word] = m
    let k: Kind | undefined
    if (com) k = 'com'
    else if (str) k = 'str'
    else if (num) k = 'num'
    else if (word) k = LIT.has(word) ? 'lit' : kw.has(l === 'sql' ? word.toLowerCase() : word) ? 'kw' : undefined
    push(code.slice(at, m.index))
    push(all, k)
    at = m.index + all.length
  }
  push(code.slice(at))
  return out.length ? out : [{ v: code }]
}
