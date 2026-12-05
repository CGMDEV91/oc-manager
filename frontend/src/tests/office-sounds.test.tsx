// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SoundControl from '../office/SoundControl'
import { createNotifier, loadSound, saveSound, type Cue } from '../office/sounds'
import type { EventType, OfficeEvent } from '../office/types'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const ev = (type: EventType, session = 'a', extra: Partial<OfficeEvent> = {}): OfficeEvent => ({ type, session, ts: 1, ...extra })

function setup() {
  const heard: Cue[] = []
  let clock = 0
  const notifier = createNotifier((c) => heard.push(c), () => clock)
  const send = (...events: OfficeEvent[]) => events.forEach((e) => { clock += 2000; notifier.event(e) })
  return { heard, notifier, send }
}

describe('office sounds', () => {
  it('rings once per request and at the end of a turn', () => {
    const { heard, send } = setup()
    send(ev('busy'), ev('wait.permission'), ev('wait.permission'), ev('wait.done'), ev('wait.question'), ev('wait.done'), ev('idle'), ev('idle'))
    expect(heard).toEqual(['permission', 'question', 'done'])
  })

  it('stays quiet for subagents ending, failed turns and what was there before', () => {
    const { heard, notifier, send } = setup()
    send(ev('busy', 'sub', { parent: 'a' }), ev('idle', 'sub'), ev('busy'), ev('error', 'a', { code: 500 }), ev('idle'))
    notifier.snapshot([{ session: 'b', ts: 1, busy: false, wait: 'permission' }])
    send(ev('wait.permission', 'b'), ev('idle', 'c'))
    expect(heard).toEqual([])
  })

  it('does not repeat the same sound in a burst', () => {
    const heard: Cue[] = []
    const notifier = createNotifier((c) => heard.push(c), () => 0)
    for (const id of ['a', 'b', 'c']) { notifier.event(ev('busy', id)); notifier.event(ev('idle', id)) }
    expect(heard).toEqual(['done'])
  })

  it('is off by default and remembers the choice in this browser', () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
    expect(loadSound()).toEqual({ on: false, volume: 0.5 })
    saveSound({ on: true, volume: 0.8 })
    expect(loadSound()).toEqual({ on: true, volume: 0.8 })
    const change = vi.fn()
    render(<SoundControl value={{ on: false, volume: 0.5 }} onChange={change} />)
    expect(screen.queryByRole('slider')).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sounds' }))
    expect(change).toHaveBeenCalledWith({ on: true, volume: 0.5 })
  })
})
