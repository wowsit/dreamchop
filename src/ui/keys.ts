import { useEffect, useRef } from 'react'
import { ACTIONS, type ActionId } from './actions'

/** True while the person is writing text or using a dropdown. Knobs and checkboxes are not typing. */
export function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLInputElement | null
  if (!el?.tagName) return false
  if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  return el.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(el.type)
}

type Press = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>

/** Does this key press match a shortcut like "Ctrl+Shift+Z", "Space" or "+"? */
export function matches(combo: string, e: Press): boolean {
  const parts = combo === '+' ? ['+'] : combo.split('+')
  const key = parts[parts.length - 1]
  const need = (m: string) => parts.length > 1 && parts.includes(m)
  if (need('Ctrl') !== (e.ctrlKey || e.metaKey) || need('Alt') !== e.altKey) return false
  // Signs like + need Shift on some keyboards, so Shift doesn't count for them.
  const sign = key.length === 1 && !/[a-z0-9]/i.test(key)
  if (!sign && need('Shift') !== e.shiftKey) return false
  if (key === 'Space') return e.code === 'Space' || e.key === ' '
  // With Shift or Alt some keyboards report another letter: the key's place counts too.
  if (/^[A-Z]$/.test(key)) return e.key.toLowerCase() === key.toLowerCase() || (e.altKey && e.code === `Key${key}`)
  return e.key === key
}

/** What lies on top gets a key first. */
export const LEVEL = { app: 0, window: 1, float: 2, dialog: 3, menu: 4 } as const

/** Return false to let the key go on to whatever lies below. */
type Handler = (e: KeyboardEvent) => unknown
export type Handlers = Partial<Record<ActionId, Handler>>
type Layer = {
  level: number
  handlers: Handlers
  /** Only listen while this is true (for example: the click was in this window). */
  when?: (e: KeyboardEvent) => boolean
  /** Keys that aren't single actions, like piano notes. Return true when used. */
  other?: (e: KeyboardEvent) => boolean
  /** Nothing below gets a key. 'undo': only undo and redo still work. */
  modal?: boolean | 'undo'
}

const layers: { current: Layer }[] = []
const UNDO: ActionId[] = ['app.undo', 'app.redo']
const ON_SLIDER = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']

/** Give a key press to the topmost layer that wants it. Exported for the tests. */
export function dispatch(e: KeyboardEvent): boolean {
  const t = e.target as HTMLInputElement | null
  const typing = isTyping(t)
  const onSlider = t?.tagName === 'INPUT' && t.type === 'range' && ON_SLIDER.includes(e.key) && !e.ctrlKey && !e.altKey
  let only: ActionId[] | null = null
  const order = layers.map((l, i) => ({ l, i })).sort((a, b) => b.l.current.level - a.l.current.level || b.i - a.i)
  for (const { l } of order) {
    const layer = l.current
    if (layer.when && !layer.when(e)) continue
    for (const id of Object.keys(layer.handlers) as ActionId[]) {
      const a = ACTIONS[id] as { keys: readonly string[]; typing?: boolean; repeat?: boolean }
      if ((only && !only.includes(id)) || (typing && !a.typing) || onSlider) continue
      if (!a.keys.some((k) => matches(k, e))) continue
      // Holding a key down only repeats actions made for it (moving, undo).
      if (e.repeat && !a.repeat) return true
      if (layer.handlers[id]!(e) !== false) return true
    }
    if (!only && !typing && !onSlider && layer.other?.(e)) return true
    if (layer.modal === 'undo') only = UNDO
    else if (layer.modal) return false
  }
  return false
}

let listening = false
let space = false
function listen() {
  if (listening) return
  listening = true
  window.addEventListener(
    'keydown',
    (e) => {
      if (!dispatch(e)) return
      if (e.key === ' ') space = true
      e.preventDefault()
      e.stopPropagation()
    },
    true,
  )
  // Firefox also "clicks" the focused button when Space comes up again: not when Space was used.
  window.addEventListener(
    'keyup',
    (e) => {
      if (e.key !== ' ' || !space) return
      space = false
      e.preventDefault()
    },
    true,
  )
}

/** Let a window answer its actions from the central list (ui/actions.ts) while it is open. */
export function useKeys(level: keyof typeof LEVEL, handlers: Handlers, opts: Omit<Layer, 'level' | 'handlers'> & { on?: boolean } = {}) {
  const { on = true, ...rest } = opts
  const layer = useRef<Layer>({ level: LEVEL[level], handlers })
  layer.current = { ...rest, level: LEVEL[level], handlers }
  useEffect(() => {
    if (!on) return
    listen()
    layers.push(layer)
    return () => void layers.splice(layers.indexOf(layer), 1)
  }, [on])
}
