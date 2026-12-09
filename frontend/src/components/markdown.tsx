/** A small Markdown renderer for agent replies: code blocks, headings, lists, quotes, rules, bold, italics, inline code
 *  and links. It builds React elements (never HTML strings), so nothing in a reply can run in the page. No dependency. */
import type { ReactNode } from 'react'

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

export function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      {blocks(text).map((b, i) => {
        const k = `b${i}`
        switch (b.t) {
          case 'code':
            return <pre key={k} className="md-pre" data-lang={b.lang || undefined}><code>{b.text}</code></pre>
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
}
