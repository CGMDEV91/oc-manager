// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { migrateStorage } from '../services/legacyStorage'

describe('preferences saved by older versions', () => {
  beforeEach(() => localStorage.clear())

  it('move from fam-* and ocm-* to och-* and the old keys go', () => {
    localStorage.setItem('fam-theme', 'light')
    localStorage.setItem('ocm-office-view', '{"calm":true}')
    migrateStorage()
    expect(localStorage.getItem('och-theme')).toBe('light')
    expect(localStorage.getItem('och-office-view')).toBe('{"calm":true}')
    expect(localStorage.getItem('fam-theme')).toBeNull()
    expect(localStorage.getItem('ocm-office-view')).toBeNull()
  })

  it('never overwrite a newer value and do nothing the second time', () => {
    localStorage.setItem('och-sidebar', 'open')
    localStorage.setItem('ocm-sidebar', 'collapsed')
    migrateStorage()
    migrateStorage()
    expect(localStorage.getItem('och-sidebar')).toBe('open')
    expect(localStorage.getItem('ocm-sidebar')).toBeNull()
  })

  it('leave keys of other apps alone', () => {
    localStorage.setItem('fam-practice-pet', 'x')
    localStorage.setItem('other', 'y')
    migrateStorage()
    expect(localStorage.getItem('fam-practice-pet')).toBe('x')
    expect(localStorage.getItem('other')).toBe('y')
  })
})
