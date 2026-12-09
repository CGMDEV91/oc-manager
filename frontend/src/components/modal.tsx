import { useEffect, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icons'

/** A window over the page. Title and buttons stay put and only the middle scrolls, so nothing is ever covered. While it
 *  is open the page behind does not scroll, so there is only one scrollbar. */
export function Modal({ label, title, subtitle, onClose, footer, children, className = '' }: {
  label: string; title: string; subtitle?: string; onClose: () => void; footer?: ReactNode; children: ReactNode
  /** Extra classes for the window, for a different size or look. */
  className?: string
}) {
  useEffect(() => {
    const before = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose() }
    window.addEventListener('keydown', onKey)
    return () => { document.documentElement.style.overflow = before; window.removeEventListener('keydown', onKey) }
  }, [onClose])
  // Drawn directly in the document: inside an animated page "fixed" would be relative to that page, not to the screen.
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={label} className={`modal card ${className}`}>
        <div className="modal-head">
          <div className="min-w-0">
            <h2 className="break-words text-lg font-semibold">{title}</h2>
            {subtitle && <p className="muted mono break-all text-xs">{subtitle}</p>}
          </div>
          <button type="button" className="btn btn-sm" aria-label="Close" onClick={onClose} autoFocus><Icon name="x" size={14} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}
