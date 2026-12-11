import { useState } from 'react'
import { Icon } from './icons'
import { Modal } from './modal'
import { promptInstall, useInstallMode } from '../services/install'

/** The header's "Install app" button. Hidden inside the installed app and on desktop browsers that cannot install it. */
export function InstallAppButton() {
  const mode = useInstallMode()
  const [steps, setSteps] = useState(false)
  if (!mode) return null
  const onClick = () => {
    if (mode === 'prompt') void promptInstall()
    else setSteps(true)
  }
  return (
    <>
      <button className="icon-btn" onClick={onClick} title="Install app" aria-label="Install app">
        <Icon name="download" size={17} />
      </button>
      {steps && (
        <Modal label="Install app" title="Install app" subtitle="Adds OpenCode Harbor to your home screen" onClose={() => setSteps(false)}>
          {mode === 'ios' ? (
            <div className="space-y-3 text-sm">
              <div>
                <p className="font-semibold">Safari</p>
                <ol className="muted ml-5 list-decimal space-y-1">
                  <li>Tap Share (the square with an arrow) in the bar at the bottom.</li>
                  <li>Scroll down and tap Add to Home Screen, then Add.</li>
                </ol>
              </div>
              <div>
                <p className="font-semibold">Chrome</p>
                <ol className="muted ml-5 list-decimal space-y-1">
                  <li>Tap Share in the address bar.</li>
                  <li>Scroll to the end of the list and tap Add to Home Screen. If it is not there, tap Edit Actions and turn it on.</li>
                </ol>
              </div>
              <p className="muted text-xs">The share sheet must show this site at the top, not another page.</p>
            </div>
          ) : (
            <ol className="muted ml-5 list-decimal space-y-1 text-sm">
              <li>Open the browser menu (⋮ next to the address).</li>
              <li>Tap Install app, or Add to Home screen and then Install.</li>
              <li>If neither is there, reload the page and try again.</li>
            </ol>
          )}
        </Modal>
      )}
    </>
  )
}
