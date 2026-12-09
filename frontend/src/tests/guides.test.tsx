// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import Guides from '../pages/Guides'

afterEach(() => { cleanup(); location.hash = '' })

describe('guides', () => {
  it('shows a card per guide first, each leading to its own page', () => {
    location.hash = '#guides'
    render(<Guides />)
    expect(screen.getByRole('link', { name: 'Google Gemini: open the guide' }).getAttribute('href')).toBe('#guides/gemini')
    expect(screen.getByRole('link', { name: 'OpenRouter: open the guide' }).getAttribute('href')).toBe('#guides/openrouter')
    expect(screen.queryByText('Create the account')).toBeNull()
  })

  it('has a guide for each free-tier provider, with its limits and terms pages to read', () => {
    location.hash = '#guides'
    render(<Guides />)
    for (const name of ['Groq', 'Cerebras', 'Mistral', 'NVIDIA NIM']) expect(screen.getByRole('link', { name: `${name}: open the guide` })).toBeTruthy()
    cleanup()
    location.hash = '#guides/groq'
    render(<Guides />)
    expect(screen.getByRole('link', { name: 'Current free limits' }).getAttribute('href')).toContain('groq.com')
    expect(screen.getByRole('link', { name: 'Terms of use' })).toBeTruthy()
    expect(screen.getByText(/Choose/).textContent).toContain('Groq (API key)')
    expect(screen.getByText(/Free limits change without notice/)).toBeTruthy()
  })

  it('opens the steps of one guide, with a way back', () => {
    location.hash = '#guides/openrouter'
    render(<Guides />)
    expect(screen.getByText('Get the API key')).toBeTruthy()
    expect(screen.getByRole('link', { name: /All guides/ }).getAttribute('href')).toBe('#guides')
  })
})
