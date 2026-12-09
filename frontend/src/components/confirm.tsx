import { useEffect, useRef, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Icon } from './icons'
import { Modal } from './modal'

export type Ask = {
  title: string
  /** What happens if the user goes ahead. */
  message?: ReactNode
  /** Text of the button that goes ahead (default "OK"). */
  confirm?: string
  cancel?: string
  /** Red button: the action deletes or cannot be undone. */
  danger?: boolean
}

function ConfirmDialog({ ask, onDone }: { ask: Ask; onDone: (ok: boolean) => void }) {
  const yes = useRef<HTMLButtonElement>(null)
  useEffect(() => { yes.current?.focus() }, [])
  return (
    <Modal label={ask.title} title={ask.title} onClose={() => onDone(false)} className="modal-confirm"
      footer={(
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" className="btn" onClick={() => onDone(false)}>{ask.cancel ?? 'Cancel'}</button>
          <button type="button" ref={yes} className={`btn ${ask.danger ? 'btn-danger-solid' : 'btn-primary'}`} onClick={() => onDone(true)}>
            {ask.danger && <Icon name="trash" size={14} />}{ask.confirm ?? 'OK'}
          </button>
        </div>
      )}>
      {typeof ask.message === 'string' ? <p className="whitespace-pre-line text-sm">{ask.message}</p> : ask.message}
    </Modal>
  )
}

/** Asks the user to confirm in one of the app's own windows instead of the browser's. Resolves true when they go ahead,
 *  false when they cancel, press Escape or click outside. It needs nothing mounted: each question draws its own window. */
export function ask(question: Ask): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const done = (ok: boolean) => {
      resolve(ok)
      setTimeout(() => { root.unmount(); host.remove() })
    }
    root.render(<ConfirmDialog ask={question} onDone={done} />)
  })
}
