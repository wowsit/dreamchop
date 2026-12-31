import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { GAP, WINDOWS, half, isOpen, resizeSide, useDeck, winDef, type Float, type Group, type Rect, type Side, type Spot, type WinDef } from '../ui/deck'

export function Icon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

const GROUPS: Group[] = ['Play', 'Arrange', 'Sound']

/** Every window, grouped, with a mint light on the ones already open. */
export function WindowList({ onPick, available }: { onPick: (id: string) => void; available: (id: string) => boolean }) {
  const deck = useDeck()
  return (
    <div className="dd-list">
      {GROUPS.map((g) => (
        <div className="dd-group" key={g}>
          <span>{g}</span>
          {WINDOWS.filter((w) => w.group === g && available(w.id)).map((w) => {
            const on = isOpen(deck, w.id)
            return (
              <button key={w.id} className="dd-item" onClick={() => onPick(w.id)} title={on ? `Move ${w.title} here` : `Open ${w.title} here`}>
                <i>
                  <Icon d={w.icon} />
                </i>
                <span>{w.title}</span>
                <b className={`led ${on ? 'on' : ''}`} />
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** The dashed outline a closed window left. Its plus turns the outline itself into the list. */
function Slot({ spot, available }: { spot: Spot; available: (id: string) => boolean }) {
  const [choosing, setChoosing] = useState(false)
  const locked = useDeck((s) => s.locked)
  // A click that lands here right after closing the window was meant for that window, not for this space.
  const [born] = useState(() => performance.now())
  return (
    <div className={`dd-slot ${choosing ? 'choosing' : ''}`}>
      {!locked && (
        <button
          className="dd-light small"
          title="Remove this space"
          aria-label="Remove this space"
          onClick={() => useDeck.getState().removeSpot(spot.id)}
        />
      )}
      {choosing ? (
        <WindowList
          available={available}
          onPick={(id) => {
            useDeck.getState().openAt(id, spot.id)
            setChoosing(false)
          }}
        />
      ) : (
        <button className="add" onClick={() => performance.now() - born > 700 && setChoosing(true)} aria-label="Choose what goes here" title="Choose what goes here">
          <svg width="30" height="30" viewBox="0 0 30 30" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
            <path d="M15 5v20M5 15h20" />
          </svg>
        </button>
      )}
    </div>
  )
}

/**
 * Follow the pointer until it lets go. The element keeps the pointer (also outside the page), and
 * moves come at most once per frame, so a slow redraw never piles up.
 */
function follow(e: React.PointerEvent, cursor: string, onMove: (dx: number, dy: number, ev: PointerEvent) => void, onEnd?: (cancelled: boolean) => void) {
  const el = e.currentTarget as HTMLElement
  const { clientX: x0, clientY: y0, pointerId } = e
  let raf = 0
  let last: PointerEvent | null = null
  const run = () => {
    raf = 0
    if (last) onMove(last.clientX - x0, last.clientY - y0, last)
    last = null
  }
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    last = ev
    if (!raf) raf = requestAnimationFrame(run)
  }
  const end = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    cancelAnimationFrame(raf)
    if (ev.type === 'pointerup') last = ev
    run()
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointerup', end)
    el.removeEventListener('pointercancel', end)
    document.body.classList.remove('deck-dragging')
    onEnd?.(ev.type === 'pointercancel')
  }
  try {
    el.setPointerCapture(pointerId)
  } catch {
    /* the pointer is already gone */
  }
  document.body.style.setProperty('--drag-cursor', cursor)
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', end)
  el.addEventListener('pointercancel', end)
}
const dragging = () => document.body.classList.add('deck-dragging')

/** Change the layout and let every window glide from where it is on screen to its new place. */
function glide(change: () => void) {
  const all = () => [...document.querySelectorAll<HTMLElement>('.deck > .deck-spot')]
  const before = new Map(all().map((el) => [el.dataset.spot, el.getBoundingClientRect()]))
  flushSync(change)
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  for (const el of all()) {
    const a = before.get(el.dataset.spot)
    const b = el.getBoundingClientRect()
    if (!a || (Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1)) continue
    el.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
  }
}

type Drop = { id: string; side: Side | null; rect: Rect }
/** Where a window dragged to this point lands: near a side of another window beside it, else in its place. */
function dropAt(deck: HTMLElement, me: string, x: number, y: number): Drop | null {
  const d = deck.getBoundingClientRect()
  const { spots } = useDeck.getState()
  const cw = d.width + GAP
  const ch = d.height + GAP
  const px = (r: Rect): Rect => ({ x: r.x * cw, y: r.y * ch, w: r.w * cw - GAP, h: r.h * ch - GAP })
  const mx = x - d.left
  const my = y - d.top
  // The nearest one counts, so gaps and the space around the deck work too.
  const away = (r: Rect) => Math.hypot(Math.max(r.x - mx, 0, mx - r.x - r.w), Math.max(r.y - my, 0, my - r.y - r.h))
  const t = spots.map((s) => ({ s, r: px(s) })).sort((a, b) => away(a.r) - away(b.r))[0]
  if (!t || t.s.id === me || t.s.pin) return null
  const u = Math.max(0, Math.min(1, (mx - t.r.x) / t.r.w))
  const v = Math.max(0, Math.min(1, (my - t.r.y) / t.r.h))
  const near = ([['l', u], ['r', 1 - u], ['t', v], ['b', 1 - v]] as [Side, number][]).sort((a, b) => a[1] - b[1])[0]
  if (near[1] > 0.25) return { id: t.s.id, side: null, rect: t.r }
  return { id: t.s.id, side: near[0], rect: px(half(t.s, near[0])) }
}

const MIN_FLOAT = { w: 280, h: 160 }
/** Resize a rectangle by dragging one of its sides, kept on the screen. */
function sized(r: Rect, side: string, dx: number, dy: number): Rect {
  const out = { ...r }
  if (side.includes('r')) out.w = Math.max(MIN_FLOAT.w, Math.min(window.innerWidth - r.x, r.w + dx))
  if (side.includes('l')) {
    out.w = Math.max(MIN_FLOAT.w, Math.min(r.x + r.w, r.w - dx))
    out.x = r.x + r.w - out.w
  }
  if (side.includes('b')) out.h = Math.max(MIN_FLOAT.h, Math.min(window.innerHeight - r.y, r.h + dy))
  return out
}
const moved = (r: Rect, dx: number, dy: number): Rect => ({ ...r, x: Math.max(0, Math.min(window.innerWidth - 120, r.x + dx)), y: Math.max(0, Math.min(window.innerHeight - 40, r.y + dy)) })

/**
 * One window: ink outline, header with its lights, a grip to move it, its name. `floating`: it lies
 * freely above the rows. `fixed`: the clip and piano windows, which float and have no place in the rows.
 */
function Window({ def, children, fixed, floating, pinned = false, onClose }: { def: WinDef; children: ReactNode; fixed?: boolean; floating?: Float; pinned?: boolean; onClose?: () => void }) {
  const allLocked = useDeck((s) => s.locked)
  const locked = allLocked || pinned
  const full = useDeck((s) => s.full === def.id)
  const body = useRef<HTMLDivElement>(null)
  const [empty, setEmpty] = useState(false)
  const free = fixed || !!floating

  // A window with nothing to show right now shows its icon, quietly.
  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    const check = () => setEmpty(el.childElementCount === 0)
    check()
    const mo = new MutationObserver(check)
    mo.observe(el, { childList: true })
    return () => mo.disconnect()
  }, [])

  function grab(e: React.PointerEvent) {
    if (e.button !== 0 || full || (locked && !fixed)) return
    if (free) return shape(e, '')
    if (isNarrow()) return
    const frame = (e.currentTarget as HTMLElement).closest('.deck-spot') as HTMLElement
    const deck = frame.parentElement as HTMLElement
    const mark = document.createElement('div')
    mark.className = 'deck-drop'
    let on = false
    let drop: Drop | null = null
    follow(
      e,
      'grabbing',
      (dx, dy, ev) => {
        if (!on) {
          if (Math.hypot(dx, dy) < 6) return // a wobble while clicking
          on = true
          dragging()
          frame.classList.add('lifted')
          deck.append(mark)
        }
        frame.style.transform = `translate(${dx}px, ${dy}px)`
        drop = dropAt(deck, def.id, ev.clientX, ev.clientY)
        mark.hidden = !drop
        if (drop) Object.assign(mark.style, { left: `${drop.rect.x}px`, top: `${drop.rect.y}px`, width: `${drop.rect.w}px`, height: `${drop.rect.h}px` })
      },
      (cancelled) => {
        if (!on) return
        mark.remove()
        glide(() => {
          frame.classList.remove('lifted')
          frame.style.transform = ''
          if (!drop || cancelled) return
          if (drop.side) useDeck.getState().move(def.id, drop.id, drop.side)
          else useDeck.getState().swap(def.id, drop.id)
        })
      },
    )
  }

  /** Move (no side) or resize a window that lies above the rows. */
  function shape(e: React.PointerEvent, side: string) {
    if (e.button !== 0) return
    e.stopPropagation()
    if (side) e.preventDefault()
    const el = (e.currentTarget as HTMLElement).closest('.deck-float') as HTMLElement
    const b = el.getBoundingClientRect()
    const r0: Rect = { x: b.left, y: b.top, w: b.width, h: b.height }
    let r = r0
    let on = false
    const cursor = !side ? 'grabbing' : side === 'b' ? 'ns-resize' : side === 'rb' ? 'nwse-resize' : side === 'lb' ? 'nesw-resize' : 'ew-resize'
    follow(
      e,
      cursor,
      (dx, dy) => {
        if (!on) {
          if (!side && Math.hypot(dx, dy) < 4) return
          on = true
          dragging()
        }
        r = side ? sized(r0, side, dx, dy) : moved(r0, dx, dy)
        Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, right: 'auto', bottom: 'auto', width: `${r.w}px` })
        if (side.includes('b')) {
          el.style.height = `${r.h}px`
          el.classList.add('sized')
        }
      },
      () => on && floating && useDeck.getState().setFloat(def.id, r),
    )
  }

  function toggleFloat(e: React.MouseEvent) {
    const d = useDeck.getState()
    const b = (e.currentTarget as HTMLElement).closest('.dd-window')!.getBoundingClientRect()
    if (full) d.toggleFull(def.id)
    if (floating) return glide(() => d.dock(def.id))
    const w = Math.max(360, Math.min(b.width, window.innerWidth * 0.6))
    const h = Math.max(380, Math.min(b.height, window.innerHeight * 0.6))
    glide(() => d.float(def.id, { x: Math.max(0, Math.min(b.left + 20, window.innerWidth - w - 10)), y: Math.max(0, Math.min(b.top + 20, window.innerHeight - h - 10)), w, h }))
  }

  return (
    <section className={`dd-window bg-${def.bg} ${full ? 'full' : ''}`} data-win={def.id} aria-label={def.title}>
      <div
        className="dd-head"
        onPointerDown={(e) => !(e.target as HTMLElement).closest('button, input, select, textarea, [contenteditable]') && grab(e)}
        onDoubleClick={(e) => !(e.target as HTMLElement).closest('button, input, select, textarea, [contenteditable]') && !fixed && useDeck.getState().toggleFull(def.id)}
      >
        {fixed && onClose && <button className="dd-light" onClick={onClose} aria-label={`Close ${def.title}`} title="Close">
            <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
        }
        {!fixed && !allLocked && (
          <button className="dd-light" onClick={() => useDeck.getState().close(def.id)} aria-label={`Close ${def.title}`} title="Close">
            <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
        )}
        {!fixed && (
          <button className="dd-light fill" onClick={() => useDeck.getState().toggleFull(def.id)} aria-pressed={full} aria-label={`Fill the screen with ${def.title}`} title={full ? 'Back to the layout' : 'Fill the screen'}>
            <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 4V2h2M6 2h2v2M8 6v2H6M4 8H2V6" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
        )}
        {!fixed && !locked && (
          <button className="dd-light float" onClick={toggleFloat} aria-pressed={!!floating} aria-label={floating ? `Put ${def.title} back into the layout` : `Make ${def.title} a floating window`} title={floating ? 'Put it back into the layout' : 'Make it a floating window'}>
            <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M4 1.5h4.5V6H4zM6 6v2.5H1.5V4H4" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinejoin="round" /></svg>
          </button>
        )}
        {!fixed && !allLocked && (
          <button className="dd-light pin" onClick={() => useDeck.getState().pin(def.id)} aria-pressed={pinned} aria-label={`Lock ${def.title}`} title={pinned ? 'Locked: nothing moves or resizes it. Click to unlock' : 'Lock it where it is'}>
            <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d={pinned ? 'M3 4.5V3a2 2 0 0 1 4 0v1.5' : 'M3 4.5V3a2 2 0 0 1 3.8-.8'} stroke="currentColor" strokeWidth="1.4" fill="none" strokeLinecap="round" /><rect x="1.8" y="4.5" width="6.4" height="4.3" rx="1" fill="currentColor" /></svg>
          </button>
        )}
        {!fixed && !locked && (
          <span className="dd-grip" title={`Drag to move ${def.title}`} aria-hidden>
            <Icon d="M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01" />
          </span>
        )}
        <h2>{def.title}</h2>
        <span className="dd-title-extra" data-title={def.id} />
        <span className="dd-space" />
        <span className="dd-tools" data-tools={def.id} />
      </div>
      <div className="dd-body" ref={body}>
        {children}
      </div>
      {empty && (
        <div className="dd-empty" aria-hidden>
          <Icon d={def.icon} size={44} />
        </div>
      )}
      {free && !full && (fixed || !locked) && ['l', 'r', 'b', 'lb', 'rb'].map((side) => <span key={side} className={`dd-rs ${side}`} onPointerDown={(e) => shape(e, side)} />)}
    </section>
  )
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)

/** A window's inside. It only redraws when the app does, not on every step of a drag. */
const Inside = memo(({ id, content }: { id: string; content: (id: string) => ReactNode }) => <>{content(id)}</>)

const isNarrow = () => window.innerWidth <= 760

const SIDES = ['l', 'r', 't', 'b', 'lt', 'rt', 'lb', 'rb']
const cursorOf = (side: string) => (side.length === 1 ? (side === 'l' || side === 'r' ? 'ew-resize' : 'ns-resize') : side === 'lt' || side === 'rb' ? 'nwse-resize' : 'nesw-resize')
const MIN_PX = { w: 170, h: 110 }

/** Every side and corner of a window: drag it to resize that window. */
function Edges({ id }: { id: string }) {
  function pull(e: React.PointerEvent, sides: string) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const deck = (e.currentTarget as HTMLElement).closest('.deck') as HTMLElement
    const size = { x: deck.clientWidth + GAP, y: deck.clientHeight + GAP }
    const min = { w: MIN_PX.w / size.x, h: MIN_PX.h / size.y }
    const from = useDeck.getState().spots
    const me = from.find((s) => s.id === id)
    if (!me) return
    const others = from.filter((s) => s !== me)
    let on = false
    follow(e, cursorOf(sides), (dx, dy) => {
      // Pressing alone never changes anything.
      if (!on && Math.hypot(dx, dy) < 3) return
      if (!on) dragging()
      on = true
      let next = from
      for (const side of sides as Iterable<Side>) {
        const x = side === 'l' || side === 'r'
        const full = x ? size.x : size.y
        const d = x ? dx : dy
        const edge = { l: me.x, r: me.x + me.w, t: me.y, b: me.y + me.h }[side]
        let to = edge + d / full
        // Close to where it started or to another window's side, it lines up with that.
        const marks = [edge, ...others.flatMap((s) => (x ? [s.x, s.x + s.w] : [s.y, s.y + s.h]))]
        const near = marks.map((m) => ({ m, off: Math.abs(m - to) * full })).sort((a, b) => a.off - b.off)[0]
        if (near.off < 6 && Math.abs(d) >= 6) to = near.m
        next = resizeSide(next, id, side, to, min)
      }
      useDeck.getState().setSpots(next)
    })
  }
  return SIDES.map((side) => <span key={side} className={`deck-edge ${side}`} style={{ cursor: cursorOf(side) }} onPointerDown={(e) => pull(e, side)} />)
}

/**
 * The deck: the windows in their places below the top deck, and the floating windows above them.
 * `content` gives each window's inside; `available` says which windows can be opened now.
 */
export function Deck({ content, available, extra }: { content: (id: string) => ReactNode; available: (id: string) => boolean; extra?: { def: WinDef; node: ReactNode; onClose?: () => void } | null }) {
  const spots = useDeck((s) => s.spots)
  const floats = useDeck((s) => s.floats)
  const full = useDeck((s) => s.full)
  const locked = useDeck((s) => s.locked)
  const main = useRef<HTMLElement>(null)
  // Phones: one window below the other, and the page scrolls.
  const [narrow, setNarrow] = useState(isNarrow)
  const [room, setRoom] = useState(() => Math.max(240, window.innerHeight - 170))
  useLayoutEffect(() => {
    const measure = () => {
      setNarrow(isNarrow())
      if (main.current) setRoom(Math.max(240, window.innerHeight - main.current.getBoundingClientRect().top - GAP))
    }
    measure()
    window.addEventListener('resize', measure)
    const ro = new ResizeObserver(measure)
    const top = document.querySelector('.topdeck')
    if (top) ro.observe(top)
    return () => {
      window.removeEventListener('resize', measure)
      ro.disconnect()
    }
  }, [])

  if (full && winDef(full)) {
    return (
      <main className="deck full" ref={main} style={{ height: room }}>
        <div className="deck-spot" data-spot={full} style={{ left: 0, top: 0, width: '100%', height: room }}>
          <Window def={winDef(full)!} floating={floats.find((f) => f.id === full)} pinned={[...spots, ...floats].some((s) => s.id === full && s.pin)}>
            <Inside id={full} content={content} />
          </Window>
        </div>
      </main>
    )
  }

  const order = [...spots].sort((a, b) => a.y - b.y || a.x - b.x)
  return (
    <main className={`deck ${narrow ? 'stack' : ''}`} ref={main} style={narrow ? undefined : { height: room }}>
      {/* In a steady order: a window that moves is never taken out of the page, so it keeps its state. */}
      {[...spots].sort(byId).map((s) => (
        <div
          key={s.id}
          className="deck-spot"
          data-spot={s.id}
          style={narrow ? { order: order.indexOf(s), height: s.slot ? 120 : 400 } : {
            left: `calc((100% + ${GAP}px) * ${s.x})`,
            top: s.y * (room + GAP),
            width: `calc((100% + ${GAP}px) * ${s.w} - ${GAP}px)`,
            height: s.h * (room + GAP) - GAP,
          }}
        >
          {s.slot ? (
            <Slot spot={s} available={available} />
          ) : (
            <Window def={winDef(s.id)!} pinned={!!s.pin}>
              <Inside id={s.id} content={content} />
            </Window>
          )}
          {!locked && !narrow && !s.pin && <Edges id={s.id} />}
        </div>
      ))}
      {[...floats]
        .sort(byId)
        .map((f) => (
          <div
            key={`float-${f.id}`}
            className="deck-float sized"
            data-spot={f.id}
            style={{ left: Math.max(0, Math.min(f.x, window.innerWidth - 120)), top: Math.max(0, Math.min(f.y, window.innerHeight - 40)), right: 'auto', bottom: 'auto', width: f.w, height: f.h, zIndex: 21 + floats.indexOf(f) }}
            onPointerDownCapture={() => useDeck.getState().front(f.id)}
          >
            <Window def={winDef(f.id)!} floating={f} pinned={!!f.pin}>
              <Inside id={f.id} content={content} />
            </Window>
          </div>
        ))}
      {extra && (
        <div className="deck-float" data-spot={extra.def.id} key={extra.def.id}>
          <Window def={extra.def} fixed onClose={extra.onClose}>
            {extra.node}
          </Window>
        </div>
      )}
    </main>
  )
}

/**
 * Put controls into a window's header: `slot="tools"` (right side) or `slot="title"` (right after the name).
 * Renders nothing when that window isn't open.
 */
export function WinTools({ win, slot = 'tools', children }: { win: string; slot?: 'tools' | 'title'; children: ReactNode }) {
  const [el, setEl] = useState<Element | null>(null)
  useLayoutEffect(() => {
    const find = () => setEl(document.querySelector(`[data-${slot}="${win}"]`))
    find()
    const mo = new MutationObserver(find)
    mo.observe(document.body, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [win, slot])
  return el ? createPortal(children, el) : null
}
