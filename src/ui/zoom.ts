import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { clamp } from '../project/util'
import { drag } from './drag'

/** The nearest thing around `el` that can scroll up and down. */
function upDown(el: HTMLElement): HTMLElement {
  for (let x: HTMLElement | null = el; x; x = x.parentElement) if (x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(x).overflowY)) return x
  return el
}

/**
 * The mouse wheel in every time view: it zooms around the mouse. Shift scrolls sideways, Ctrl up and
 * down. `scale` is the pixels per beat (or per step), `left` where time 0 starts inside the scroller.
 * Returns zoom(factor) for + and − buttons, which keep the middle in place.
 */
export function useWheelZoom(box: RefObject<HTMLElement | null>, { scale, min, max, onScale, left = 0 }: { scale: number; min: number; max: number; onScale: (v: number) => void; left?: number }) {
  const drawn = useRef(scale)
  drawn.current = scale
  const now = useRef(scale)
  const frame = useRef(0)
  if (!frame.current) now.current = scale
  const keep = useRef<{ t: number; x: number } | null>(null)
  const set = useRef(onScale)
  set.current = onScale
  const zoom = (factor: number, clientX?: number) => {
    const el = box.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const x = clientX === undefined ? left + (r.width - left) / 2 : clientX - r.left
    const t = keep.current?.x === x ? keep.current.t : (el.scrollLeft + x - left) / drawn.current
    const next = clamp(now.current * factor, min, max)
    if (next === now.current) return
    keep.current = { t, x }
    now.current = next
    // One redraw per screen frame, however many wheel steps come in.
    frame.current ||= requestAnimationFrame(() => {
      frame.current = 0
      set.current(now.current)
    })
  }
  // Once it is drawn at the new size, put the same moment back under the mouse.
  useLayoutEffect(() => {
    const k = keep.current
    keep.current = null
    if (k && box.current) box.current.scrollLeft = left + k.t * scale - k.x
  }, [scale]) // eslint-disable-line react-hooks/exhaustive-deps
  const wheel = (e: WheelEvent) => {
    const el = box.current
    // A knob inside turns with the wheel itself.
    if (!el || e.defaultPrevented) return
    e.preventDefault()
    if (e.ctrlKey || e.metaKey) upDown(el).scrollTop += e.deltaY
    else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) el.scrollLeft += e.deltaY || e.deltaX
    else zoom(Math.exp(-e.deltaY * 0.0025), e.clientX)
  }
  useEffect(() => () => (cancelAnimationFrame(frame.current), void (frame.current = 0)), [])
  const live = useRef(wheel)
  live.current = wheel
  // A native listener, so the page doesn't scroll too. Without deps: the box may appear later.
  useEffect(() => {
    const el = box.current
    if (!el) return
    const on = (e: WheelEvent) => live.current(e)
    el.addEventListener('wheel', on, { passive: false })
    return () => el.removeEventListener('wheel', on)
  })
  return zoom
}

/** Hold the mouse wheel down and drag: move along a time view. Returns false for the other buttons. */
export function wheelPan(e: React.PointerEvent, el: HTMLElement | null): boolean {
  if (e.button !== 1 || !el) return false
  e.preventDefault() // no browser auto-scroll
  const x0 = e.clientX
  const left = el.scrollLeft
  drag((ev) => void (el.scrollLeft = left - (ev.clientX - x0)))
  return true
}
