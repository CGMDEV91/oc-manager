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

  it('opens the steps of one guide, with a way back', () => {
    location.hash = '#guides/openrouter'
    render(<Guides />)
    expect(screen.getByText('Get the API key')).toBeTruthy()
    expect(screen.getByRole('link', { name: /All guides/ }).getAttribute('href')).toBe('#guides')
  })
})
