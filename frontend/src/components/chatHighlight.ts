/** A tiny syntax highlighter for the chat's code blocks and file previews: a few regular expressions per language that
 *  split code into tokens (keyword, string, comment, number...). Coloured with theme variables in index.css. It only
 *  returns text pieces, never HTML, so nothing in a reply can run in the page. No dependency. */

export type TokenKind = 'kw' | 'str' | 'com' | 'num' | 'fn' | 'type' | 'lit' | 'prop' | 'tag' | 'attr' | 'var' | 'meta' | 'add' | 'del'
export type Token = [TokenKind | null, string]

type Rule = [TokenKind | 'ident' | 'key', string]
type Lang = { rules: Rule[]; keywords?: Set<string>; literals?: Set<string>; flags?: string; nocase?: boolean }

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const IDENT: Rule = ['ident', '[A-Za-z_$][\\w$]*']
const NUM: Rule = ['num', '\\b(?:0[xXbBoO][\\da-fA-F_]+|\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?[nLfFuU]?)\\b']
// Unfinished comments and strings run to the end of the text ((?![\s\S]): with the m flag $ is a line end). Rules that
// can fail after a long run start only where a word starts and are bounded, so a long line never takes quadratic time.
const SLASH: Rule[] = [['com', '//.*'], ['com', '/\\*[\\s\\S]*?(?:\\*/|(?![\\s\\S]))']]
const DQ: Rule = ['str', '"(?:\\\\.|[^"\\\\\\n])*"?']
const SQ: Rule = ['str', "'(?:\\\\.|[^'\\\\\\n])*'?"]
const BQ: Rule = ['str', '`(?:\\\\[\\s\\S]|[^`\\\\])*`?']
const HASH: Rule = ['com', '(?<![\\w$\\\\])#.*']
const LIT = words('true false null undefined nil None True False NaN Infinity')

const JS = words(`as async await break case catch class const continue debugger default delete do else enum export extends finally for
  from function get if implements import in instanceof interface let new of private protected public readonly return satisfies set
  static super switch this throw try type typeof var void while with yield declare namespace keyof infer abstract`)
const PY = words(`and as assert async await break class continue def del elif else except finally for from global if import in is lambda
  nonlocal not or pass raise return try while with yield match case self`)
const SH = words(`if then else elif fi for while until do done case esac function in return local export readonly declare unset shift
  exit set source alias select time`)
const SQL = words(`select from where and or not insert into values update set delete create table index view drop alter add column primary
  key foreign references join left right inner outer full on group by order having limit offset as distinct union all case when then
  else end is null like in between exists default unique check with returning begin commit rollback transaction asc desc count sum avg
  min max integer int text varchar boolean real date timestamp`)
const GO = words(`break case chan const continue default defer else fallthrough for func go goto if import interface map package range
  return select struct switch type var string int int64 int32 float64 bool byte rune error any`)
const JAVA = words(`abstract assert boolean break byte case catch char class const continue default do double else enum extends final
  finally float for goto if implements import instanceof int interface long native new package private protected public return short
  static strictfp super switch synchronized this throw throws transient try void volatile while var record yield sealed permits
  fun val when object data override suspend companion internal lateinit struct typedef unsigned signed sizeof namespace template
  typename using virtual delete include define`)
const RUST = words(`as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref
  return self Self static struct super trait type unsafe use where while i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64
  bool char str String Vec Option Result Some Ok Err Box`)

const C_LIKE = (keywords: Set<string>, extra: Rule[] = []): Lang => ({ rules: [...SLASH, ...extra, DQ, SQ, NUM, IDENT], keywords, literals: LIT })

const LANGS: Record<string, Lang> = {
  js: C_LIKE(JS, [BQ]),
  json: { rules: [['key', '"(?:\\\\.|[^"\\\\\\n])*"(?=\\s*:)'], DQ, ['num', '-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b'], ...SLASH, IDENT], literals: LIT },
  py: { rules: [HASH, ['str', '[rbfuRBFU]{0,2}"""[\\s\\S]*?(?:"""|(?![\\s\\S]))'], ['str', "[rbfuRBFU]{0,2}'''[\\s\\S]*?(?:'''|(?![\\s\\S]))"],
    ['str', '[rbfuRBFU]{0,2}"(?:\\\\.|[^"\\\\\\n])*"?'], ['str', "[rbfuRBFU]{0,2}'(?:\\\\.|[^'\\\\\\n])*'?"], ['meta', '@[\\w.]+'], NUM, IDENT],
    keywords: PY, literals: LIT },
  sh: { rules: [HASH, DQ, ['str', "'[^']*'?"], ['var', '\\$(?:\\{[^}\\n]*\\}?|[\\w@#?*!$-])'], NUM, ['ident', '[A-Za-z_][\\w-]*']],
    keywords: SH, literals: words('true false') },
  css: { rules: [['com', '/\\*[\\s\\S]*?(?:\\*/|(?![\\s\\S]))'], DQ, SQ, ['kw', '@[\\w-]+'], ['num', '#[\\da-fA-F]{3,8}\\b'],
    ['prop', '(?<![\\w-])[\\w-]{1,80}(?=[ \\t]*:[^:{;\\n]{0,200}[;}])'], ['num', '-?\\b\\d+(?:\\.\\d+)?(?:%|[a-zA-Z]+)?'], ['fn', '(?<![\\w-])[\\w-]{1,80}(?=\\()'], ['tag', '[.#]?[A-Za-z_-][\\w-]*']] },
  html: { rules: [['com', '<!--[\\s\\S]*?(?:-->|(?![\\s\\S]))'], ['meta', '<![^>]*>?'], ['tag', '</?[\\w:.-]+'], ['tag', '/?>'], ['attr', '(?<![\\w:@.-])[\\w:@.-]{1,80}(?==)'], DQ, SQ] },
  sql: { rules: [['com', '--.*'], ['com', '/\\*[\\s\\S]*?(?:\\*/|(?![\\s\\S]))'], ['str', "'(?:''|[^'])*'?"], DQ, NUM, IDENT], keywords: SQL, literals: LIT, nocase: true },
  yaml: { rules: [HASH, ['prop', '^[ \\t]*(?:- +)?[\\w./@$-]+(?=[ \\t]*:(?:\\s|$))'], ['meta', '^---$'], DQ, SQ, ['meta', '[&*][\\w-]+'], NUM, IDENT],
    literals: words('true false null yes no on off ~') },
  go: C_LIKE(GO, [BQ]),
  java: C_LIKE(JAVA),
  rust: C_LIKE(RUST),
  diff: { rules: [['meta', '^(?:diff |index |\\+\\+\\+ |--- |@@).*'], ['add', '^\\+.*'], ['del', '^-.*']] },
  md: { rules: [['kw', '^#{1,6} .*'], ['str', '`[^`\\n]{1,200}`'], ['meta', '^```.*'], ['meta', '^[ \\t]*(?:[-*+]|\\d+[.)])(?= )'],
    ['fn', '\\[[^[\\]\\n]{0,200}\\]\\([^()\\n]{0,300}\\)'], ['kw', '\\*\\*[^*\\n]{1,200}\\*\\*'], ['com', '^>.*']] },
}
const ALIAS: Record<string, string> = {
  javascript: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', typescript: 'js', tsx: 'js', mts: 'js',
  jsonc: 'json', json5: 'json', python: 'py', py3: 'py', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', shellscript: 'sh', ps1: 'sh',
  scss: 'css', less: 'css', xml: 'html', svg: 'html', vue: 'html', htm: 'html', yml: 'yaml', golang: 'go', kotlin: 'java', kt: 'java',
  c: 'java', cpp: 'java', 'c++': 'java', h: 'java', cs: 'java', csharp: 'java', rs: 'rust', patch: 'diff', markdown: 'md',
}

/** The language a fence or file extension names, or '' when the highlighter does not know it. */
export function langOf(name: string): string {
  const l = name.toLowerCase().replace(/^.*\./, '')
  return Object.hasOwn(LANGS, l) ? l : Object.hasOwn(ALIAS, l) ? ALIAS[l] : ''   // a fence named "constructor" is no language
}

const compiled = new Map<string, RegExp>()
/** Too big to colour quickly: shown as plain text. */
const MAX = 60_000

export function highlight(code: string, lang: string): Token[] {
  const id = langOf(lang)
  const def = LANGS[id]
  if (!def || code.length > MAX) return [[null, code]]
  let re = compiled.get(id)
  if (!re) { re = new RegExp(def.rules.map(([, src]) => `(${src})`).join('|'), 'gm'); compiled.set(id, re) }
  re.lastIndex = 0
  const out: Token[] = []
  const push = (kind: TokenKind | null, text: string) => {
    const last = out[out.length - 1]
    if (last && last[0] === kind) last[1] += text
    else out.push([kind, text])
  }
  let at = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(code))) {
    if (!m[0]) { re.lastIndex++; continue }
    if (m.index > at) push(null, code.slice(at, m.index))
    const rule = def.rules[m.slice(1).findIndex((g) => g !== undefined)]
    let kind: TokenKind | null = rule[0] === 'key' ? 'prop' : (rule[0] as TokenKind)
    if (rule[0] === 'ident') {
      const w = def.nocase ? m[0].toLowerCase() : m[0]
      kind = def.keywords?.has(w) ? 'kw' : def.literals?.has(m[0]) ? 'lit'
        : /^\s*\(/.test(code.slice(re.lastIndex, re.lastIndex + 40)) ? 'fn' : /^[A-Z][a-z]\w*$/.test(m[0]) ? 'type' : null
    }
    push(kind, m[0])
    at = re.lastIndex
  }
  if (at < code.length) push(null, code.slice(at))
  return out
}
