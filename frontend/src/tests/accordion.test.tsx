// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { Section } from '../components/accordion'

afterEach(cleanup)

it('opening a section folds the others and keeps what was typed', () => {
  render(<><Section title="One"><input aria-label="first" /></Section><Section title="Two">second</Section></>)
  const [one, two] = ['One', 'Two'].map((name) => screen.getByRole('button', { name: new RegExp(name) }))
  expect(one.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(one)
  fireEvent.change(screen.getByLabelText('first'), { target: { value: 'kept' } })
  fireEvent.click(two)
  expect(one.getAttribute('aria-expanded')).toBe('false')
  expect(two.getAttribute('aria-expanded')).toBe('true')
  expect((screen.getByLabelText('first') as HTMLInputElement).value).toBe('kept')
})
