import { describe, expect, it } from 'vitest'
import { ACTIONS, SHORTCUT_GROUPS, keyOf, type ActionId } from './actions'
import { isTyping, matches } from './keys'

const press = (key: string, m: Partial<KeyboardEvent> = {}) => ({ key, code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...m })

describe('shortcuts', () => {
  it('match only with exactly their modifiers', () => {
    expect(matches('Ctrl+Z', press('z', { ctrlKey: true }))).toBe(true)
    expect(matches('Ctrl+Z', press('Z', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(matches('Ctrl+Shift+Z', press('Z', { ctrlKey: true, shiftKey: true }))).toBe(true)
    expect(matches('Ctrl+Z', press('z', { metaKey: true }))).toBe(true)
    expect(matches('S', press('s'))).toBe(true)
    expect(matches('S', press('s', { ctrlKey: true }))).toBe(false)
    expect(matches('ArrowLeft', press('ArrowLeft', { shiftKey: true }))).toBe(false)
  })
  it('+ works with and without Shift', () => {
    expect(matches('+', press('+'))).toBe(true)
    expect(matches('+', press('+', { shiftKey: true }))).toBe(true)
  })
  it('no key means two things in one window', () => {
    const seen = new Map<string, ActionId>()
    for (const id of Object.keys(ACTIONS) as ActionId[])
      for (const k of ACTIONS[id].keys as readonly string[]) {
        const at = `${id.split('.')[0]} ${k}`
        expect(seen.get(at), at).toBeUndefined()
        seen.set(at, id)
      }
  })
  it('duplicate is Ctrl+B in every window', () => {
    const dup = (Object.keys(ACTIONS) as ActionId[]).filter((id) => id.endsWith('.duplicate'))
    expect(dup).toHaveLength(4)
    for (const id of dup) expect(keyOf(id)).toBe('Ctrl+B')
  })
  it('Settings shows every action', () => {
    const shown = new Set(SHORTCUT_GROUPS.flatMap((g) => g.ids))
    expect((Object.keys(ACTIONS) as ActionId[]).filter((id) => !shown.has(id) && !id.startsWith('menu.'))).toEqual([])
  })
  it('knobs and checkboxes are not typing', () => {
    const el = (tagName: string, type = '') => ({ tagName, type }) as unknown as EventTarget
    expect(isTyping(el('INPUT', 'range'))).toBe(false)
    expect(isTyping(el('INPUT', 'text'))).toBe(true)
    expect(isTyping(el('SELECT'))).toBe(true)
    expect(isTyping(el('BUTTON'))).toBe(false)
  })
})
