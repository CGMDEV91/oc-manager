// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ImportCopy } from '../components/forModel'
import { diff, filesFrom, promptFor } from '../services/forModel'

afterEach(cleanup)

it('the files of the prompt can be read back, with or without a code fence', () => {
  const files = [{ path: 'SKILL.md', content: 'one\ntwo' }, { path: 'x.bin', content: null }]
  expect(filesFrom(promptFor('Notes', files))).toEqual({ 'SKILL.md': 'one\ntwo' })
  expect(filesFrom('Here:\n=== FILE: a.md ===\n```md\nhi\n```\n=== END FILE ===')).toEqual({ 'a.md': 'hi' })
  expect(diff('a\nb\nc', 'a\nB\nc')!.map((l) => l.mark + l.text)).toEqual([' a', '-b', '+B', ' c'])
})

it('shows what changes before using it and ignores unknown files', () => {
  const apply = vi.fn()
  render(<ImportCopy files={[{ path: 'a.md', content: 'old', size: 3 }]} current={(f) => f.content!} onApply={apply} />)
  fireEvent.click(screen.getByRole('button', { name: /Import an edited copy/ }))
  fireEvent.change(screen.getByLabelText("The model's answer"), { target: { value: '=== FILE: a.md ===\nnew\n=== END FILE ===\n=== FILE: evil.sh ===\nx\n=== END FILE ===' } })
  expect(screen.getByText(/Ignored.*evil\.sh/)).toBeTruthy()
  expect(apply).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Use these changes' }))
  expect(apply).toHaveBeenCalledWith({ 'a.md': 'new' })
})
