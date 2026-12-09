import { fireEvent, waitFor } from '@testing-library/react'
import { expect } from 'vitest'

/** Answers the app's confirmation window (components/confirm.tsx) and returns its text. */
export async function answer(ok: boolean, text?: RegExp): Promise<string> {
  const box = await waitFor(() => {
    const el = document.querySelector<HTMLElement>('.modal-confirm')
    if (!el) throw new Error('no confirmation window')
    return el
  })
  const said = box.textContent ?? ''
  if (text) expect(said).toMatch(text)
  const buttons = [...box.querySelectorAll<HTMLButtonElement>('.modal-foot button')]
  fireEvent.click(ok ? buttons[buttons.length - 1] : buttons[0])
  await waitFor(() => expect(box.isConnected).toBe(false))
  return said
}
