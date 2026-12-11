// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InstallAppButton } from '../components/installApp'
import { resetInstallForTests } from '../services/install'

const agents = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgent')!
function setup({ ua = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140', standalone = false, coarse = false } = {}) {
  Object.defineProperty(navigator, 'userAgent', { value: ua, configurable: true })
  window.matchMedia = vi.fn((q: string) => ({
    matches: (q.includes('standalone') && standalone) || (q.includes('coarse') && coarse),
    media: q, addEventListener() {}, removeEventListener() {},
  })) as unknown as typeof window.matchMedia
}

function fireInstallable() {
  const e = new Event('beforeinstallprompt') as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
  e.prompt = vi.fn(async () => {})
  e.userChoice = Promise.resolve({ outcome: 'accepted' })
  act(() => { window.dispatchEvent(e) })
  return e
}

beforeEach(() => resetInstallForTests())
afterEach(() => { cleanup(); Object.defineProperty(navigator, 'userAgent', agents) })

describe('Install app button', () => {
  it('is hidden on a desktop browser that cannot install the page', () => {
    setup()
    render(<InstallAppButton />)
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull()
  })

  it('opens the browser install dialog once the page is installable', async () => {
    setup()
    render(<InstallAppButton />)
    const e = fireInstallable()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Install app' })) })
    expect(e.prompt).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull()
  })

  it('shows the Share steps on an iPhone', () => {
    setup({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1', coarse: true })
    render(<InstallAppButton />)
    fireEvent.click(screen.getByRole('button', { name: 'Install app' }))
    expect(screen.getByRole('dialog', { name: 'Install app' }).textContent).toContain('Add to Home Screen')
  })

  it('shows the menu steps on a phone browser that gave no install event', () => {
    setup({ ua: 'Mozilla/5.0 (Linux; Android 15) Firefox/140', coarse: true })
    render(<InstallAppButton />)
    fireEvent.click(screen.getByRole('button', { name: 'Install app' }))
    expect(screen.getByRole('dialog', { name: 'Install app' }).textContent).toContain('Install app')
  })

  it('is hidden inside the installed app', () => {
    setup({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1', standalone: true, coarse: true })
    render(<InstallAppButton />)
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull()
  })
})
