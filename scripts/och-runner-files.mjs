// Files in the chat: what the person attaches to a message, and files of the project they download from the chat.
// Attachments the models read directly (images, PDFs, text) travel inside the message; any other kind is saved under
// this app's own uploads folder and the message says where, so the agent can open it with its tools.
import fs from 'node:fs'
import path from 'node:path'

export const MAX_ATTACHMENTS = 8
export const MAX_ATTACHED_BYTES = 6 * 1024 * 1024        // all the files of one message together
export const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024
export const CHUNK_BYTES = 2 * 1024 * 1024                // one answer frame stays under the server's 4 MB
const MAX_INLINE_TEXT = 512 * 1024
const MAX_SHOWN_DATA = 700 * 1024                         // a data: URL longer than this is left out of what is sent back

const IMAGE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const TEXT_EXT = new Set(['txt', 'md', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'html', 'htm', 'css', 'js', 'mjs', 'ts', 'tsx', 'jsx',
  'py', 'java', 'kt', 'go', 'rs', 'rb', 'php', 'c', 'h', 'cpp', 'cs', 'sh', 'ps1', 'sql', 'toml', 'ini', 'log', 'env', 'properties', 'gradle', 'svg'])
const MIME = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', html: 'text/html',
  zip: 'application/zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }

const ext = (name) => (/\.([A-Za-z0-9]{1,10})$/.exec(name)?.[1] ?? '').toLowerCase()
export const mimeOf = (name) => MIME[ext(name)] ?? (TEXT_EXT.has(ext(name)) ? 'text/plain' : 'application/octet-stream')
/** A file name safe on every system: no folders, no control or reserved characters. */
export const safeName = (name) => String(name ?? '').split(/[\\/]/).pop().replace(/[\x00-\x1f<>:"|?*]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'file'
const isText = (mime, name) => mime.startsWith('text/') || /^application\/(json|xml|x?-?yaml|javascript|typescript|x-sh|sql|toml)$/.test(mime) || TEXT_EXT.has(ext(name))

/** Checks and decodes the attachments of one message: [{ name, mime, bytes }]. */
export function decodeFiles(files) {
  if (files === undefined || files === null) return []
  if (!Array.isArray(files) || files.length > MAX_ATTACHMENTS) throw Object.assign(new Error(`Up to ${MAX_ATTACHMENTS} files per message.`), { status: 400 })
  let total = 0
  return files.map((f) => {
    if (typeof f?.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(f.data)) throw Object.assign(new Error('Bad attachment.'), { status: 400 })
    const name = safeName(f.name)
    const bytes = Buffer.from(f.data, 'base64')
    total += bytes.length
    if (total > MAX_ATTACHED_BYTES) throw Object.assign(new Error('The files of one message can be 6 MB in all.'), { status: 413 })
    const given = typeof f.mime === 'string' && /^[a-z]+\/[A-Za-z0-9.+-]{1,100}$/.test(f.mime) ? f.mime : ''
    return { name, mime: given && given !== 'application/octet-stream' ? given : mimeOf(name), bytes }
  })
}

/** Saves an attachment the model cannot read inline; returns its full path. */
function save(uploadsDir, session, file) {
  const dir = path.join(uploadsDir, String(session).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) || 'chat')
  fs.mkdirSync(dir, { recursive: true })
  let target = path.join(dir, file.name)
  for (let n = 2; fs.existsSync(target); n++) target = path.join(dir, file.name.replace(/(\.[^.]*)?$/, (e) => `-${n}${e ?? ''}`))
  fs.writeFileSync(target, file.bytes)
  return target
}

const kind = (f) => (IMAGE.has(f.mime) ? 'image' : f.mime === 'application/pdf' ? 'pdf' : isText(f.mime, f.name) && f.bytes.length <= MAX_INLINE_TEXT ? 'text' : 'saved')
const savedNote = (paths) => (paths.length ? `\n\nAttached file${paths.length > 1 ? 's' : ''}, saved on this computer:\n${paths.map((p) => `- ${p}`).join('\n')}` : '')

/** OpenCode: the text plus one file part per image, PDF or text file; other files are saved and named in the text. */
export function openCodeParts(text, files, uploadsDir, session) {
  const saved = []
  const parts = []
  for (const f of files) {
    if (kind(f) === 'saved') { saved.push(save(uploadsDir, session, f)); continue }
    parts.push({ type: 'file', mime: kind(f) === 'text' ? 'text/plain' : f.mime, filename: f.name, url: `data:${kind(f) === 'text' ? 'text/plain' : f.mime};base64,${f.bytes.toString('base64')}` })
  }
  const body = `${text ?? ''}${savedNote(saved)}`.trim()
  return [...(body ? [{ type: 'text', text: body }] : []), ...parts]
}

/** Claude Code: content blocks (image, document, text) and the text; other files are saved and named in the text. */
export function claudeContent(text, files, uploadsDir, session) {
  const saved = []
  const blocks = []
  for (const f of files) {
    const k = kind(f)
    if (k === 'image') blocks.push({ type: 'image', source: { type: 'base64', media_type: f.mime, data: f.bytes.toString('base64') } })
    else if (k === 'pdf') blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.bytes.toString('base64') }, title: f.name })
    else if (k === 'text') blocks.push({ type: 'text', text: `<file name="${f.name}">\n${f.bytes.toString('utf8')}\n</file>` })
    else saved.push(save(uploadsDir, session, f))
  }
  const body = `${text ?? ''}${savedNote(saved)}`.trim()
  return [...blocks, ...(body ? [{ type: 'text', text: body }] : [])]
}

/** File parts to show in the chat for what was attached (small images keep their picture). */
export function shownParts(files) {
  return files.map((f) => ({ type: 'file', mime: f.mime, filename: f.name,
    url: IMAGE.has(f.mime) && f.bytes.length * 1.37 < MAX_SHOWN_DATA ? `data:${f.mime};base64,${f.bytes.toString('base64')}` : '' }))
}

/** Leaves big data: URLs out of messages and events, so an answer or event never outgrows one frame. */
export function slim(value) {
  if (Array.isArray(value)) return value.map(slim)
  if (!value || typeof value !== 'object') return value
  if (value.type === 'file' && typeof value.url === 'string' && value.url.startsWith('data:') && value.url.length > MAX_SHOWN_DATA) return { ...value, url: '' }
  if (value.type === 'image' && value.source?.type === 'base64' && (value.source.data?.length ?? 0) > MAX_SHOWN_DATA) return { ...value, source: { ...value.source, data: '' } }
  const out = {}
  for (const [k, v] of Object.entries(value)) out[k] = v && typeof v === 'object' ? slim(v) : v
  return out
}

/** One piece of a file to download, after checking it is inside an allowed folder (links followed). */
export function readPiece(file, offset, allowedRoots, inside) {
  let real
  try { real = fs.realpathSync(file) } catch { throw Object.assign(new Error('No such file.'), { status: 404 }) }
  const roots = allowedRoots.map((r) => { try { return fs.realpathSync(r) } catch { return r } })
  if (!inside(real, roots)) throw Object.assign(new Error('That file is not inside an allowed folder.'), { status: 403 })
  const stat = fs.statSync(real)
  if (!stat.isFile()) throw Object.assign(new Error('That is not a file.'), { status: 400 })
  if (stat.size > MAX_DOWNLOAD_BYTES) throw Object.assign(new Error('Files over 100 MB are not sent through the chat.'), { status: 413 })
  const start = Math.max(0, Math.min(Number(offset) || 0, stat.size))
  const buf = Buffer.alloc(Math.min(CHUNK_BYTES, stat.size - start))
  if (buf.length) { const fd = fs.openSync(real, 'r'); try { fs.readSync(fd, buf, 0, buf.length, start) } finally { fs.closeSync(fd) } }
  return { name: path.basename(real), mime: mimeOf(real), size: stat.size, offset: start, data: buf.toString('base64'), done: start + buf.length >= stat.size }
}
