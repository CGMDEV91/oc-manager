// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Picker } from '../components/picker'

const groups = [{ label: 'Models', items: Array.from({ length: 12 }, (_, i) => ({ value: `m${i}`, label: `Model ${i}` })) }]

describe('Picker on a phone', () => {
  afterEach(() => { cleanup(); Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 }) })

  it('stays open when the keyboard resizes the page, and does not raise the keyboard by itself', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    let picked = ''
    render(<Picker label="Model" icon="models" value="m0" groups={groups} onChange={(v) => { picked = v }} search />)
    fireEvent.click(screen.getByRole('button', { name: 'Model' }))
    expect(document.activeElement).not.toBe(screen.getByLabelText('Search models'))
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 400 })
    fireEvent(window, new Event('resize'))
    expect(screen.getByRole('listbox', { name: 'Model' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Search models'), { target: { value: 'Model 11' } })
    fireEvent.click(screen.getByText('Model 11'))
    expect(picked).toBe('m11')
  })
})
