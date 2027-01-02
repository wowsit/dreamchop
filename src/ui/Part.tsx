import { drag } from './drag'
import { clamp } from '../project/util'

/**
 * Picking a part of a sound, the same everywhere (Chop, the pad chooser):
 * drag across the wave to pick, drag a grip to move that end, drag inside to move the whole part,
 * Shift + click to bring the nearer end here. At the side of the view it scrolls along.
 */
export type Span = { a: number; b: number }
export type PartZone = 'start' | 'end' | 'in' | 'out'

/** Shorter than this isn't a part. */
const MIN = 0.01

/** The part after dragging from `from` to `to` (all in the sound's own time). An end dragged past the other one swaps with it. */
export function movedPart(zone: PartZone, part: Span | null, from: number, to: number, length: number, snap: (t: number) => number): Span {
  const at = (t: number) => clamp(snap(clamp(t, 0, length)), 0, length)
  if (zone === 'in' && part) {
    const d = clamp(snap(part.a + to - from) - part.a, -part.a, length - part.b)
    return { a: part.a + d, b: part.b + d }
  }
  const [fixed, free] =
    zone === 'start' && part ? [part.b, at(part.a + to - from)] : zone === 'end' && part ? [part.a, at(part.b + to - from)] : [clamp(from, 0, length), at(to)]
  return { a: Math.min(fixed, free), b: Math.max(fixed, free) }
}

type Options = {
  part: Span | null
  length: number
  /** The time under the mouse. */
  at: (clientX: number) => number
  /** Pulls a time to what is near it; free (Alt) leaves it. */
  snap: (t: number, free: boolean) => number
  /** What shows the sound, and how to scroll it sideways. */
  view: HTMLElement
  scrollBy: (px: number) => void
  /** false: dragging inside the part picks a new one. */
  inside?: boolean
  onChange: (p: Span | null) => void
  onUp: (p: Span | null, moved: boolean, t: number) => void
  /** The mouse went somewhere else (true): the part stays as it was. */
  elsewhere?: (e: PointerEvent) => boolean
}

/** Start from a pointerdown on the wave or on one of the grips. */
export function dragPart(e: React.PointerEvent, o: Options) {
  const x0 = e.clientX
  const y0 = e.clientY
  const t0 = o.at(x0)
  const old = o.part
  const grip = (e.target as Element).closest<HTMLElement>('[data-part]')?.dataset.part as 'start' | 'end' | undefined
  const inPart = !!old && t0 >= old.a && t0 <= old.b
  const reach = e.shiftKey && !!old && !grip
  const zone: PartZone = reach ? 'out' : (grip ?? (inPart && o.inside !== false ? 'in' : 'out'))
  const from = reach ? (Math.abs(t0 - old.a) < Math.abs(t0 - old.b) ? old.b : old.a) : zone === 'out' ? o.snap(clamp(t0, 0, o.length), e.altKey) : t0
  let now = old
  let moved = false
  let away = false
  let last: { clientX: number; altKey: boolean } = e
  let frame = 0
  const apply = () => {
    now = movedPart(zone, old, from, o.at(last.clientX), o.length, (t) => o.snap(t, last.altKey))
    o.onChange(now)
  }
  const scroll = () => {
    const r = o.view.getBoundingClientRect()
    const x = last.clientX
    // Only towards the side it is dragged to, faster the further out.
    const over = x > x0 && x > r.right - 24 ? x - r.right + 24 : x < x0 && x < r.left + 24 ? x - r.left - 24 : 0
    if (over && !away) {
      o.scrollBy(clamp(over / 3, -30, 30))
      apply()
    }
    frame = requestAnimationFrame(scroll)
  }
  const start = () => {
    moved = true
    frame = requestAnimationFrame(scroll)
  }
  if (reach) {
    start()
    apply()
  }
  drag(
    (ev) => {
      if (!moved) {
        if (Math.abs(ev.clientX - x0) < 4 && Math.abs(ev.clientY - y0) < 4) return
        start()
      }
      last = ev
      away = !!o.elsewhere?.(ev)
      if (away) {
        now = old
        o.onChange(old)
      } else apply()
    },
    () => {
      cancelAnimationFrame(frame)
      if (moved && now && now.b - now.a < MIN) {
        now = old
        o.onChange(old)
      }
      o.onUp(now, moved, t0)
    },
  )
}

/** The part's two ends, to grab. They hang outwards, so a short part stays free; at the sound's own
 * ends (0 and width) they turn inwards, or they couldn't be seen. x0 and x1 in pixels. */
export function PartGrips({ x0, x1, top = 0, bottom = 0, width = Infinity, label, onStep }: { x0: number; x1: number; width?: number; top?: number; bottom?: number; label: (edge: 'start' | 'end') => string; onStep: (edge: 'start' | 'end', px: number) => void }) {
  const inner = Math.min(6, (x1 - x0) / 4)
  const turned = { start: x0 > -1 && x0 < 11, end: x1 < width + 1 && x1 > width - 11 }
  return (['start', 'end'] as const).map((edge) => (
    <span
      key={edge}
      className={`part-grip ${turned[edge] ? (edge === 'start' ? 'end' : 'start') : edge}`}
      data-part={edge}
      role="slider"
      tabIndex={0}
      aria-label={edge === 'start' ? 'Start of the part' : 'End of the part'}
      aria-valuenow={Math.round(edge === 'start' ? x0 : x1)}
      aria-valuetext={label(edge)}
      title={`${edge === 'start' ? 'Start' : 'End'}: ${label(edge)}. Drag to move it (arrow keys, Shift: bigger steps)`}
      style={{ top, bottom, left: edge === 'start' ? (turned.start ? x0 - inner : x0 - 14) : turned.end ? x1 - 14 : x1 - inner, width: 14 + inner }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        e.stopPropagation()
        onStep(edge, (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1))
      }}
    />
  ))
}

/** Markers over a wave: drag to move one, right-click to delete it. */
export function PartMarks({ marks, x, top = 0, bottom = 0, at, snap, onMove, onDelete }: { marks: number[]; x: (t: number) => number; top?: number; bottom?: number; at: (clientX: number) => number; snap: (t: number, free: boolean) => number; onMove: (i: number, t: number, key: string) => void; onDelete: (i: number) => void }) {
  return marks.map((m, i) => (
    <span
      key={i}
      className="part-mark"
      role="img"
      aria-label={`Marker ${i + 1}`}
      title={`Marker ${i + 1}: drag to move, right-click to delete`}
      style={{ top, bottom, left: x(m) }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        const x0 = e.clientX
        const off = m - at(x0)
        const key = `mark-${Date.now()}`
        let moved = false
        drag((ev) => {
          moved ||= Math.abs(ev.clientX - x0) >= 3
          if (moved) onMove(i, snap(at(ev.clientX) + off, ev.altKey), key)
        })
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onDelete(i)
      }}
    >
      <i>{i + 1}</i>
    </span>
  ))
}
