import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ORIGINAL, WINDOWS, availWins, groupOf, joinsOf, snapMove, snapResize, useDesk, type Rect } from '../ui/desk'
import './Desk.css'

const MIN_W = 220
const MIN_H = 120

/** Is the pointer over the top bar (and not over the window being dragged)? */
function overTopBar(x: number, y: number) {
  const bar = document.querySelector('[data-win="bar"]')
  if (!bar) return false
  const r = bar.getBoundingClientRect()
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
}

/** Is a window on screen right now (not closed, not empty)? */
const shown = (id: string) => {
  const el = document.querySelector<HTMLElement>(`[data-win="${id}"]`)
  return !!el && el.style.display !== 'none'
}

const INTERACTIVE = 'button, input, select, textarea, a, label, canvas, svg, [role="button"], [draggable="true"], .pad, .pl-scroll, .wave, .beat-grid, .chop-track'

/**
 * A box on the desk. No title bar: grab its top edge (or the empty part of its header) to drag it,
 * pull an edge to resize, and the small lights in the corner close it or make it fill the screen.
 * A box that was never moved sits in the page like before.
 */
export function Win({ id, children, closable = true }: { id: string; children: ReactNode; closable?: boolean }) {
  const title = WINDOWS.find((x) => x.id === id)?.title ?? id
  const st = useDesk((s) => s.wins[id]) ?? {}
  const z = useDesk((s) => s.order.indexOf(id) + 3)
  const top = useDesk((s) => s.order[s.order.length - 1] === id)
  // Sides touching another window: those corners go square, so they read as one.
  const joins = useDesk((s) => joinsOf(id, s.wins, shown))
  const root = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [empty, setEmpty] = useState(false)
  const floating = st.x !== undefined

  // A window whose box has nothing to show stays out of the way (and out of the bar at the top).
  useLayoutEffect(() => {
    const el = body.current
    if (!el) return
    const check = () => setEmpty(el.childElementCount === 0)
    check()
    const mo = new MutationObserver(check)
    mo.observe(el, { childList: true })
    return () => mo.disconnect()
  }, [])
  useEffect(() => {
    availWins.set(id, !empty)
    return () => availWins.set(id, false)
  }, [id, empty])

  const { front, place } = useDesk.getState()

  /** Where it is now, as a floating window (a box in the page comes out of it right where it is). */
  function rectNow() {
    const s0 = useDesk.getState().wins[id] ?? {}
    if (s0.x !== undefined) return { x: s0.x, y: s0.y!, w: s0.w!, h: s0.h! }
    const r = root.current!.getBoundingClientRect()
    const d = root.current!.closest('.desk')!.getBoundingClientRect()
    return { x: r.left - d.left, y: r.top - d.top, w: r.width, h: Math.min(r.height, window.innerHeight - 120) }
  }

  function drag(e: React.PointerEvent, mode: string) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const s0 = rectNow()
    const wins0 = useDesk.getState().wins
    // Joined windows move together; Alt pulls this one out on its own.
    const group = mode === 'move' && !e.altKey && wins0[id]?.x !== undefined ? groupOf(id, wins0, shown) : [id]
    for (const g of group) if (g !== id) front(g)
    front(id)
    const start: Record<string, Rect> = {}
    for (const g of group) {
      const w = wins0[g]
      start[g] = g === id ? s0 : { x: w.x!, y: w.y!, w: w.w!, h: w.h! }
    }
    const others = Object.entries(wins0)
      .filter(([k, w]) => !group.includes(k) && w.x !== undefined && !w.hidden && shown(k))
      .map(([, w]) => ({ x: w.x!, y: w.y!, w: w.w!, h: w.h! }))
    const x0 = e.clientX
    const y0 = e.clientY
    let started = false
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0
      const dy = ev.clientY - y0
      if (!started && Math.abs(dx) + Math.abs(dy) < 4) return
      if (!started) document.body.classList.add('desk-dragging')
      started = true
      if (mode === 'move') {
        overBar = closable && overTopBar(ev.clientX, ev.clientY)
        document.body.classList.toggle('desk-drop-bar', overBar)
        // Snap the group's outline (the grabbed window leads) onto the windows around it.
        const r = { ...s0, x: s0.x + dx, y: s0.y + dy }
        const sn = ev.shiftKey ? r : snapMove(r, others)
        let mx = sn.x - s0.x
        let my = sn.y - s0.y
        for (const g of group) {
          mx = Math.max(mx, -start[g].w + 120 - start[g].x)
          my = Math.max(my, -start[g].y)
        }
        const next = { ...useDesk.getState().wins }
        for (const g of group) next[g] = { ...next[g], ...start[g], x: start[g].x + mx, y: start[g].y + my }
        useDesk.setState({ wins: next })
        return
      }
      let p = { ...s0 }
      if (mode.includes('r')) p.w = s0.w + dx
      if (mode.includes('b')) p.h = s0.h + dy
      if (mode.includes('l')) {
        p.w = s0.w - dx
        p.x = s0.x + dx
      }
      if (!ev.shiftKey) p = snapResize(p, mode, others)
      if (p.w < MIN_W) {
        if (mode.includes('l')) p.x = s0.x + s0.w - MIN_W
        p.w = MIN_W
      }
      p.h = Math.max(MIN_H, p.h)
      place(id, p)
    }
    let overBar = false
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('desk-dragging', 'desk-drop-bar')
      // Dropped on the top bar: it goes away into the bar, and comes back from there where it was.
      if (overBar) {
        const back = wins0[id] ?? {}
        const next = { ...useDesk.getState().wins }
        for (const g of group) next[g] = g === id ? { ...back, hidden: true } : { ...next[g], ...start[g] }
        useDesk.setState({ wins: next })
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** The empty part of a box's header also drags it. */
  function onDown(e: React.PointerEvent) {
    const t = e.target as HTMLElement
    if (t.closest('.panel-head, .topbar, .win-grab-zone') && !t.closest(INTERACTIVE)) drag(e, 'move')
  }

  const hide = st.hidden || empty
  return (
    <div
      ref={root}
      className={`win ${floating ? 'float' : 'flow'} ${top && floating ? 'top' : ''} ${joins ? `joined ${[...joins].map((c) => `join-${c}`).join(' ')}` : ''}`}
      style={floating ? { left: st.x, top: st.y, width: st.w, height: st.h, zIndex: id === 'bar' ? 49 : z, display: hide ? 'none' : undefined } : { display: hide ? 'none' : undefined }}
      onPointerDownCapture={() => floating && front(id)}
      onPointerDown={onDown}
      data-win={id}
    >
      <div className="win-grab" onPointerDown={(e) => drag(e, 'move')} title={closable ? `Drag to move ${title}; drop it on the top bar to put it away` : `Drag to move ${title}`} />
      <div className="win-body" ref={body}>
        {children}
      </div>
      {['l', 'r', 'b', 'bl', 'br'].map((m) => <div key={m} className={`win-rs win-rs-${m}`} onPointerDown={(e) => drag(e, m)} />)}
    </div>
  )
}

/** The desk: dotted background, as tall as the windows on it. */
export function Desk({ children }: { children: ReactNode }) {
  const wins = useDesk((s) => s.wins)
  const h = Math.max(0, ...Object.values(wins).filter((w) => !w.hidden && w.x !== undefined).map((w) => w.y! + w.h!)) + 40
  return (
    <main className="desk workspace" style={{ minHeight: h }}>
      {children}
    </main>
  )
}

/** The bar at the top: every window (click to show / bring forward), layouts, reset. */
export function Dock() {
  const avail = useSyncExternalStore(availWins.subscribe, availWins.snapshot)
  const wins = useDesk((s) => s.wins)
  const order = useDesk((s) => s.order)
  const layouts = useDesk((s) => s.layouts)
  const [layout, setLayout] = useState('')
  const on = new Set(avail.split(','))
  const d = useDesk.getState()
  return (
    <div className="dock" role="toolbar" aria-label="Windows">
      {WINDOWS.filter((w) => w.id !== 'bar' && on.has(w.id)).map((w) => {
        const st = wins[w.id]
        const front = order[order.length - 1] === w.id && !st?.hidden
        return (
          <button
            key={w.id}
            className={`dock-item ${st?.hidden ? 'off' : ''} ${front ? 'front' : ''}`}
            onClick={() => {
              if (st?.hidden) return d.show(w.id)
              d.front(w.id)
              document.querySelector(`[data-win="${w.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
            }}
            onContextMenu={(e) => {
              e.preventDefault()
              d.toggle(w.id)
            }}
            title={st?.hidden ? `Bring ${w.title} back` : `${w.title} is on screen (right-click to put it away)`}
          >
            {w.title}
          </button>
        )
      })}
      <select
        className="dock-layouts"
        value={layout}
        aria-label="Layout"
        title="Switch to a saved layout"
        onChange={(e) => {
          const v = e.target.value
          if (v === '__save') {
            const name = window.prompt('Name this layout', layout || 'My layout')?.trim()
            if (name) {
              d.saveLayout(name)
              setLayout(name)
            }
            return
          }
          if (v === '__delete') {
            if (layout && window.confirm(`Delete the layout "${layout}"?`)) {
              d.deleteLayout(layout)
              setLayout('')
            }
            return
          }
          setLayout(v)
          if (v) d.useLayout(v)
        }}
      >
        <option value="">Layout…</option>
        {Object.keys(layouts).map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
        <option value="__save">Save this layout…</option>
        {layout && layout !== ORIGINAL && <option value="__delete">Delete "{layout}"</option>}
      </select>
      <button className="btn ghost small" onClick={() => window.confirm('Put every box back where it was at the start?') && (d.reset(), setLayout(''))} title="Put every box back where it was at the start">
        Reset
      </button>
    </div>
  )
}
