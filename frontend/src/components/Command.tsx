import { useState } from 'react'
import { Icon } from './icons'

/** A command inside a sentence: shown apart, with a button that copies only the command. */
export function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => {})
  return (
    <span className="cmd">
      <code>{text}</code>
      <button type="button" className="cmd-copy" aria-label={`Copy ${text}`} title={copied ? 'Copied' : 'Copy command'} onClick={() => void copy()}>
        <Icon name={copied ? 'check' : 'copy'} size={13} />
      </button>
    </span>
  )
}
