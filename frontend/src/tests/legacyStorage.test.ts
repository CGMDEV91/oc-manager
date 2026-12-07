// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { migrateStorage } from '../services/legacyStorage'

describe('preferences saved before 0.4.0', () => {
  beforeEach(() => localStorage.clear())

  it('move from fam-* to ocm-* and the old keys go', () => {
    localStorage.setItem('fam-theme', 'light')
    localStorage.setItem('fam-office-view', '{"calm":true}')
    migrateStorage()
    expect(localStorage.getItem('ocm-theme')).toBe('light')
    expect(localStorage.getItem('ocm-office-view')).toBe('{"calm":true}')
    expect(localStorage.getItem('fam-theme')).toBeNull()
    expect(localStorage.getItem('fam-office-view')).toBeNull()
  })

  it('never overwrite a newer value and do nothing the second time', () => {
    localStorage.setItem('ocm-sidebar', 'open')
    localStorage.setItem('fam-sidebar', 'collapsed')
    migrateStorage()
    migrateStorage()
    expect(localStorage.getItem('ocm-sidebar')).toBe('open')
    expect(localStorage.getItem('fam-sidebar')).toBeNull()
  })

  it('leave keys of other apps alone', () => {
    localStorage.setItem('fam-practice-pet', 'x')
    localStorage.setItem('other', 'y')
    migrateStorage()
    expect(localStorage.getItem('fam-practice-pet')).toBe('x')
    expect(localStorage.getItem('other')).toBe('y')
  })
})
