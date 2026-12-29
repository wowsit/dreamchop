import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ORIGINAL, WINDOWS, availWins, joinsOf, pinAll, snapMove, snapResize, useDesk } from '../ui/desk'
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
  const locked = useDesk((s) => s.locked)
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
    if (e.button !== 0 || useDesk.getState().locked) return
    e.preventDefault()
    e.stopPropagation()
    // Everything gets pinned where it is first: nothing else moves while you move this one.
    pinAll()
    front(id)
    const wins0 = useDesk.getState().wins
    const s0 = rectNow()
    const others = Object.entries(wins0)
      .filter(([k, w]) => k !== id && w.x !== undefined && !w.hidden && shown(k))
      .map(([, w]) => ({ x: w.x!, y: w.y!, w: w.w!, h: w.h! }))
    const x0 = e.clientX
    const y0 = e.clientY
    let started = false
    // Magnets: an edge sticks once it snaps, and lets go only when you pull clearly further.
    const stuck: { x: number | null; y: number | null } = { x: null, y: null }
    const RELEASE = 28
    const stick = (axis: 'x' | 'y', raw: number, snapped: number) => {
      const s = stuck[axis]
      if (s !== null && Math.abs(raw - s) < RELEASE) return s
      stuck[axis] = snapped !== raw ? snapped : null
      return snapped
    }
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0
      const dy = ev.clientY - y0
      if (!started && Math.abs(dx) + Math.abs(dy) < 4) return
      if (!started) document.body.classList.add('desk-dragging')
      started = true
      if (mode === 'move') {
        overBar = closable && overTopBar(ev.clientX, ev.clientY)
        document.body.classList.toggle('desk-drop-bar', overBar)
        const r = { ...s0, x: s0.x + dx, y: s0.y + dy }
        const sn = ev.shiftKey ? r : snapMove(r, others)
        const x = ev.shiftKey ? r.x : stick('x', r.x, sn.x)
        const y = ev.shiftKey ? r.y : stick('y', r.y, sn.y)
        place(id, { ...s0, x: Math.max(-s0.w + 120, x), y: Math.max(0, y) })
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
      if (overBar) place(id, { ...s0, hidden: true })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** The empty part of a box's header also drags it. */
  function onDown(e: React.PointerEvent) {
    const t = e.target as HTMLElement
    if (!locked && t.closest('.panel-head, .topbar, .win-grab-zone') && !t.closest(INTERACTIVE)) drag(e, 'move')
  }

  const hide = st.hidden || empty
  return (
    <div
      ref={root}
      className={`win ${locked ? 'locked' : 'unlocked'} ${floating ? 'float' : 'flow'} ${top && floating ? 'top' : ''} ${joins ? `joined ${[...joins].map((c) => `join-${c}`).join(' ')}` : ''}`}
      style={floating ? { left: st.x, top: st.y, width: st.w, height: st.h, zIndex: id === 'bar' ? 49 : z, display: hide ? 'none' : undefined } : { display: hide ? 'none' : undefined }}
      onPointerDownCapture={() => floating && front(id)}
      onPointerDown={onDown}
      data-win={id}
    >
      {!locked && <div className="win-grab" onPointerDown={(e) => drag(e, 'move')} title={closable ? `Drag to move ${title}; drop it on the top bar to put it away` : `Drag to move ${title}`} />}
      <div className="win-body" ref={body}>
        {children}
      </div>
      {!locked && ['l', 'r', 'b', 'bl', 'br'].map((m) => <div key={m} className={`win-rs win-rs-${m}`} onPointerDown={(e) => drag(e, m)} />)}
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

/** In the top bar: one menu for the boxes and layouts, and the lock beside it. */
export function Dock() {
  const avail = useSyncExternalStore(availWins.subscribe, availWins.snapshot)
  const wins = useDesk((s) => s.wins)
  const layouts = useDesk((s) => s.layouts)
  const name = useDesk((s) => s.layoutName)
  const locked = useDesk((s) => s.locked)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const on = new Set(avail.split(','))
  const d = useDesk.getState()

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', key)
    }
  }, [open])

  return (
    <div className="dock" ref={ref}>
      <button className={`dock-menu-btn ${open ? 'open' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} title="Boxes and layouts">
        {name || ORIGINAL} <span aria-hidden>▾</span>
      </button>
      <button
        className={`dock-lock ${locked ? 'on' : ''}`}
        onClick={() => d.setLocked(!locked)}
        aria-pressed={locked}
        title={locked ? 'Locked: nothing moves. Click to unlock and move boxes' : 'Unlocked: drag boxes by their top edge. Click to lock'}
      >
        {locked ? '🔒' : '🔓'}
      </button>
      {open && (
        <div className="dock-menu" role="menu">
          <div className="dock-menu-label">Boxes</div>
          {WINDOWS.filter((w) => w.id !== 'bar' && on.has(w.id)).map((w) => {
            const hidden = !!wins[w.id]?.hidden
            return (
              <button key={w.id} role="menuitemcheckbox" aria-checked={!hidden} className="dock-menu-item" onClick={() => d.toggle(w.id)} title={hidden ? `Bring ${w.title} back` : `Put ${w.title} away`}>
                <span className="dock-check">{hidden ? '' : '✓'}</span>
                {w.title}
              </button>
            )
          })}
          <div className="dock-menu-sep" />
          <div className="dock-menu-label">Layouts</div>
          {Object.keys(layouts).map((n) => (
            <button
              key={n}
              role="menuitemradio"
              aria-checked={n === name}
              className="dock-menu-item"
              onClick={() => {
                d.useLayout(n)
                setOpen(false)
              }}
            >
              <span className="dock-check">{n === name ? '•' : ''}</span>
              {n}
            </button>
          ))}
          <button
            className="dock-menu-item"
            onClick={() => {
              setOpen(false)
              pinAll()
              const n = window.prompt('Name this layout', name && name !== ORIGINAL ? name : 'My layout')?.trim()
              if (n) useDesk.getState().saveLayout(n)
            }}
          >
            <span className="dock-check" />
            Save this layout…
          </button>
          {name && name !== ORIGINAL && layouts[name] && (
            <button
              className="dock-menu-item danger"
              onClick={() => {
                setOpen(false)
                if (window.confirm(`Delete the layout "${name}"?`)) d.deleteLayout(name)
              }}
            >
              <span className="dock-check" />
              Delete "{name}"
            </button>
          )}
        </div>
      )}
    </div>
  )
}
