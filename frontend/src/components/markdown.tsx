/** A small Markdown renderer for agent replies: code blocks, headings, lists, quotes, rules, bold, italics, inline code
 *  and links. It builds React elements (never HTML strings), so nothing in a reply can run in the page. No dependency. */
import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { highlight, langOf } from './chatHighlight'

/** Copies text to the clipboard and says so for a moment. Shown on hover on a desktop, always (small) on touch screens. */
export function CopyButton({ text, label, className = '' }: { text: string; label: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState('done') } catch { setState('failed') }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), 1500)
  }
  return (
    <button type="button" className={`chat-copy ${className}`} aria-label={label} title={state === 'done' ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy'}
      onClick={() => void copy()}>
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={state === 'done' ? 'M20 6 9 17l-5-5' : 'M8 8h12v12H8zM16 8V4H4v12h4'} /></svg>
      <span>{state === 'done' ? 'Copied' : state === 'failed' ? 'Failed' : 'Copy'}</span>
    </button>
  )
}

/** Code coloured by the tiny highlighter, indentation kept. */
export const Highlighted = memo(function Highlighted({ text, lang }: { text: string; lang: string }) {
  return <>{highlight(text, lang).map(([kind, piece], i) => (kind ? <span key={i} className={`tok-${kind}`}>{piece}</span> : piece))}</>
})

/** A fenced code block: its language and a Copy button on top, the code below (scrolls sideways when long). */
export const CodeBlock = memo(function CodeBlock({ lang, text }: { lang: string; text: string }) {
  return (
    <div className="md-code-block">
      <div className="md-code-head"><span>{lang || 'code'}</span><CopyButton text={text} label="Copy code" /></div>
      <pre className="md-pre" data-lang={langOf(lang) || undefined}><code><Highlighted text={text} lang={lang} /></code></pre>
    </div>
  )
})

const SAFE_LINK = /^(https?:\/\/|mailto:)/i

/** Inline marks of one line of text. */
export function inline(text: string, key = 'i'): ReactNode[] {
  const out: ReactNode[] = []
  // Order matters: code first (its content is literal), then links, bold, italics.
  const re = /(`+)([^`]+?)\1|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*?)\*|(?<![\w])_([^_\s][^_]*?)_(?![\w])/g
  let last = 0
  let m: RegExpExecArray | null
  let n = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const k = `${key}-${n++}`
    if (m[2] !== undefined) out.push(<code key={k} className="md-code">{m[2]}</code>)
    else if (m[3] !== undefined) {
      out.push(SAFE_LINK.test(m[4])
        ? <a key={k} href={m[4]} target="_blank" rel="noreferrer noopener" className="md-link">{inline(m[3], k)}</a>
        : <span key={k}>{m[3]}</span>)
    } else if (m[5] !== undefined || m[6] !== undefined) out.push(<strong key={k}>{inline(m[5] ?? m[6], k)}</strong>)
    else out.push(<em key={k}>{inline(m[7] ?? m[8], k)}</em>)
    last = re.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

type Block =
  | { t: 'code'; lang: string; text: string } | { t: 'h'; level: number; text: string } | { t: 'hr' }
  | { t: 'quote'; text: string } | { t: 'list'; ordered: boolean; start: number; items: string[] } | { t: 'p'; text: string }

export function blocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)/)
    if (fence) {
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i].trimStart().startsWith(fence[1])) body.push(lines[i++])
      i++   // closing fence (or the end of a reply still being written)
      out.push({ t: 'code', lang: fence[2], text: body.join('\n') })
      continue
    }
    if (!line.trim()) { i++; continue }
    const h = line.match(/^(#{1,6})\s+(.*)$/)
    if (h) { out.push({ t: 'h', level: h[1].length, text: h[2] }); i++; continue }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push({ t: 'hr' }); i++; continue }
    if (/^\s*>/.test(line)) {
      const body: string[] = []
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''))
      out.push({ t: 'quote', text: body.join('\n') })
      continue
    }
    const item = line.match(/^\s*([-*+]|(\d+)[.)])\s+(.*)$/)
    if (item) {
      const ordered = item[2] !== undefined
      const items: string[] = []
      while (i < lines.length) {
        const m = lines[i].match(/^\s*([-*+]|(\d+)[.)])\s+(.*)$/)
        if (m && (m[2] !== undefined) === ordered) { items.push(m[3]); i++ }
        else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) { items[items.length - 1] += '\n' + lines[i].trim(); i++ }
        else break
      }
      out.push({ t: 'list', ordered, start: ordered ? Number(item[2]) : 1, items })
      continue
    }
    const body: string[] = []
    while (i < lines.length && lines[i].trim() && !/^(\s*(```|~~~)|#{1,6}\s|\s*>|\s*([-*+]|\d+[.)])\s)/.test(lines[i])) body.push(lines[i++])
    if (!body.length) body.push(lines[i++])
    out.push({ t: 'p', text: body.join('\n') })
  }
  return out
}

const withBreaks = (text: string, key: string) =>
  text.split('\n').flatMap((l, i) => (i ? [<br key={`${key}-br${i}`} />, ...inline(l, `${key}-${i}`)] : inline(l, `${key}-${i}`)))

/** Memoized: while a reply streams only the part that changed is drawn again. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      {blocks(text).map((b, i) => {
        const k = `b${i}`
        switch (b.t) {
          case 'code':
            return <CodeBlock key={k} lang={b.lang} text={b.text} />
          case 'h': {
            const H = `h${Math.min(b.level + 1, 6)}` as 'h2'
            return <H key={k} className="md-h">{inline(b.text, k)}</H>
          }
          case 'hr':
            return <hr key={k} className="md-hr" />
          case 'quote':
            return <blockquote key={k} className="md-quote">{withBreaks(b.text, k)}</blockquote>
          case 'list': {
            const items = b.items.map((it, j) => <li key={j}>{withBreaks(it, `${k}-${j}`)}</li>)
            return b.ordered ? <ol key={k} start={b.start} className="md-ol">{items}</ol> : <ul key={k} className="md-ul">{items}</ul>
          }
          default:
            return <p key={k}>{withBreaks(b.text, k)}</p>
        }
      })}
    </div>
  )
})
