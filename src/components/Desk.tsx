import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { HORIZONTAL, WINDOWS, currentView, horizontalWins, isBuiltIn, keepOnScreen, rescale, sortedWins, availWins, joinsOf, pinAll, snapMove, snapResize, useDesk, type Rect } from '../ui/desk'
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


type Box = Rect & { id: string }
const pick = (w: { x?: number; y?: number; w?: number; h?: number }): Rect => ({ x: w.x!, y: w.y!, w: w.w!, h: w.h! })
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Move a box to a spot with a soft slide instead of a jump. */
function glide(id: string, r: Partial<Rect>) {
  const el = document.querySelector<HTMLElement>(`[data-win="${id}"]`)
  if (el && !reduced()) {
    el.dataset.settle = '1'
    clearTimeout(Number(el.dataset.settleT))
    el.dataset.settleT = String(window.setTimeout(() => delete el.dataset.settle, 320))
  }
  useDesk.getState().place(id, r)
}

/** Put a box away into the top bar with a short shrink. */
export function putAway(id: string, back?: Partial<Rect>) {
  const el = document.querySelector<HTMLElement>(`[data-win="${id}"]`)
  const done = () => {
    if (el) delete el.dataset.leave
    useDesk.getState().place(id, { ...back, hidden: true })
  }
  if (!el || reduced()) return done()
  el.dataset.leave = '1'
  window.setTimeout(done, 170)
}

const area = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

/** The shortest way to slide `o` out from under `r`. */
function slideOut(r: Rect, o: Rect) {
  const options = [
    { x: r.x + r.w - o.x, y: 0 },
    { x: r.x - (o.x + o.w), y: 0 },
    { x: 0, y: r.y + r.h - o.y },
    { x: 0, y: Math.max(r.y - (o.y + o.h), -o.y) },
  ].filter((v) => o.y + v.y >= 0 && (v.x !== 0 || v.y !== 0))
  return options.reduce((a, b) => (Math.abs(a.x) + Math.abs(a.y) <= Math.abs(b.x) + Math.abs(b.y) ? a : b))
}

/** While dragging: boxes you pass over lean a little out of the way (only a hint, they don't move). */
function makeRoom(r: Rect | null, others: Box[], off: boolean) {
  for (const o of others) {
    const el = document.querySelector<HTMLElement>(`[data-win="${o.id}"]`)
    if (!el) continue
    const a = r && !off ? area(r, o) : 0
    if (!a || reduced()) {
      el.style.translate = ''
      continue
    }
    const v = slideOut(r!, o)
    const len = Math.hypot(v.x, v.y) || 1
    const k = Math.min(18, len * 0.25) / len
    el.style.translate = `${Math.round(v.x * k)}px ${Math.round(v.y * k)}px`
  }
}

/** On drop: a box that is now mostly covered slides out, just far enough to sit beside it. */
function settleAround(r: Rect, others: Box[]): [string, Rect][] {
  const out: [string, Rect][] = []
  for (const o of others) {
    const a = area(r, o)
    if (a < 0.3 * Math.min(r.w * r.h, o.w * o.h)) continue
    const v = slideOut(r, o)
    out.push([o.id, { ...o, x: Math.max(-o.w + 120, o.x + v.x), y: Math.max(0, o.y + v.y) }])
  }
  return out
}

/**
 * The empty space around a dropped box, bounded by the boxes next to it and the screen. The box
 * takes that space when it sits mostly in it: it's squeezed in, or the gap is close to its size.
 */
function fitGap(r: Rect, others: Box[]): Rect | null {
  const GAP = 10
  const desk = document.querySelector('.desk')?.getBoundingClientRect()
  if (!desk) return null
  const bar = useDesk.getState().wins.bar
  const b = {
    l: 12 - desk.left,
    r: document.documentElement.clientWidth - 12 - desk.left,
    t: bar?.x !== undefined && !bar.hidden ? bar.y! + bar.h! + GAP : 64,
    b: Math.max(window.innerHeight - 12 - desk.top, r.y + r.h),
  }
  const cx = r.x + r.w / 2
  const cy = r.y + Math.min(r.h / 2, 120)
  if (others.some((o) => cx > o.x && cx < o.x + o.w && cy > o.y && cy < o.y + o.h)) return null
  const vOver = (o: Rect, t: number, bt: number) => o.y < bt && o.y + o.h > t
  const hOver = (o: Rect, l: number, rt: number) => o.x < rt && o.x + o.w > l
  let l = b.l
  let rt = b.r
  for (const o of others) {
    if (!vOver(o, r.y, r.y + r.h)) continue
    if (o.x + o.w <= cx) l = Math.max(l, o.x + o.w + GAP)
    else if (o.x >= cx) rt = Math.min(rt, o.x - GAP)
  }
  let t = b.t
  let bt = b.b
  for (const o of others) {
    if (!hOver(o, l, rt)) continue
    if (o.y + o.h <= cy) t = Math.max(t, o.y + o.h + GAP)
    else if (o.y >= cy) bt = Math.min(bt, o.y - GAP)
  }
  for (const o of others) {
    if (!vOver(o, t, bt) || !hOver(o, l, rt)) continue
    if (o.x + o.w / 2 < cx) l = Math.max(l, o.x + o.w + GAP)
    else rt = Math.min(rt, o.x - GAP)
  }
  const g = { x: l, y: t, w: rt - l, h: bt - t }
  if (g.w < 160 || g.h < 100) return null
  const squeezed = others.some((o) => area(r, o) > 0)
  if (!squeezed && g.w * g.h > 2.6 * r.w * r.h) return null
  if (Math.abs(g.x - r.x) + Math.abs(g.y - r.y) + Math.abs(g.w - r.w) + Math.abs(g.h - r.h) < 4) return null
  return g
}

/** Thin lines where the moving box lines up with another one. */
function drawGuides(r: Rect | null, others: Rect[]) {
  const desk = document.querySelector('.desk')
  if (!desk) return
  let g = desk.querySelector<HTMLElement>(':scope > .desk-guides')
  if (!g) {
    g = document.createElement('div')
    g.className = 'desk-guides'
    desk.appendChild(g)
  }
  if (!r) return void (g.innerHTML = '')
  const lines: string[] = []
  const eq = (a: number, b: number) => Math.abs(a - b) < 0.5
  for (const o of others) {
    const y1 = Math.min(r.y, o.y)
    const y2 = Math.max(r.y + r.h, o.y + o.h)
    const x1 = Math.min(r.x, o.x)
    const x2 = Math.max(r.x + r.w, o.x + o.w)
    for (const a of [r.x, r.x + r.w]) for (const b of [o.x, o.x + o.w]) if (eq(a, b)) lines.push(`<i style="left:${a}px;top:${y1}px;width:1px;height:${y2 - y1}px"></i>`)
    for (const a of [r.y, r.y + r.h]) for (const b of [o.y, o.y + o.h]) if (eq(a, b)) lines.push(`<i style="left:${x1}px;top:${a}px;height:1px;width:${x2 - x1}px"></i>`)
  }
  g.innerHTML = lines.join('')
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

  // Coming back from the top bar: a short grow-in.
  const wasHidden = useRef(!!st.hidden)
  useEffect(() => {
    const el = root.current
    if (wasHidden.current && !st.hidden && el && !reduced()) {
      el.dataset.appear = '1'
      const t = window.setTimeout(() => delete el.dataset.appear, 260)
      wasHidden.current = false
      return () => clearTimeout(t)
    }
    wasHidden.current = !!st.hidden
  }, [st.hidden])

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
    // Everything gets pinned where it is first: nothing jumps while you move this one.
    pinAll()
    front(id)
    const wins0 = useDesk.getState().wins
    const s0 = rectNow()
    const others: Box[] = Object.entries(wins0)
      .filter(([k, w]) => k !== id && k !== 'bar' && w.x !== undefined && !w.hidden && shown(k))
      .map(([k, w]) => ({ id: k, x: w.x!, y: w.y!, w: w.w!, h: w.h! }))
    const barRect = wins0.bar?.x !== undefined && shown('bar') ? [{ id: 'bar', x: wins0.bar.x!, y: wins0.bar.y!, w: wins0.bar.w!, h: wins0.bar.h! }] : []
    const snapTo = [...others, ...barRect]
    const el = root.current!
    const x0 = e.clientX
    const y0 = e.clientY
    let started = false
    let cur: Rect = { ...s0 }
    // Magnets: an edge sticks once it snaps, and lets go only when you pull clearly further.
    const stuck: { x: number | null; y: number | null } = { x: null, y: null }
    const RELEASE = 28
    const stick = (axis: 'x' | 'y', raw: number, snapped: number) => {
      const s = stuck[axis]
      if (s !== null && Math.abs(raw - s) < RELEASE) return s
      stuck[axis] = snapped !== raw ? snapped : null
      return snapped
    }
    // For a little throw when you let go.
    const trail: { x: number; y: number; t: number }[] = []
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0
      const dy = ev.clientY - y0
      if (!started && Math.abs(dx) + Math.abs(dy) < 4) return
      if (!started) {
        document.body.classList.add('desk-dragging')
        el.dataset.drag = mode === 'move' ? 'move' : 'size'
      }
      started = true
      if (mode === 'move') {
        overBar = closable && overTopBar(ev.clientX, ev.clientY)
        document.body.classList.toggle('desk-drop-bar', overBar)
        const r = { ...s0, x: s0.x + dx, y: s0.y + dy }
        const sn = ev.shiftKey ? r : snapMove(r, snapTo)
        const x = ev.shiftKey ? r.x : stick('x', r.x, sn.x)
        const y = ev.shiftKey ? r.y : stick('y', r.y, sn.y)
        cur = { ...s0, x: Math.max(-s0.w + 120, x), y: Math.max(0, y) }
        place(id, cur)
        trail.push({ x: ev.clientX, y: ev.clientY, t: ev.timeStamp })
        if (trail.length > 6) trail.shift()
        drawGuides(cur, snapTo)
        makeRoom(cur, others, overBar)
        return
      }
      let p = { ...s0 }
      if (mode.includes('r')) p.w = s0.w + dx
      if (mode.includes('b')) p.h = s0.h + dy
      if (mode.includes('t')) {
        p.h = s0.h - dy
        p.y = Math.max(0, s0.y + dy)
        if (s0.y + dy < 0) p.h = s0.h + s0.y
      }
      if (mode.includes('l')) {
        p.w = s0.w - dx
        p.x = s0.x + dx
      }
      if (!ev.shiftKey) p = snapResize(p, mode, snapTo)
      const minW = id === 'output' ? 120 : MIN_W
      if (p.w < minW) {
        if (mode.includes('l')) p.x = s0.x + s0.w - minW
        p.w = minW
      }
      if (p.h < MIN_H) {
        if (mode.includes('t')) p.y = s0.y + s0.h - MIN_H
        p.h = MIN_H
      }
      cur = p
      place(id, p)
      drawGuides(cur, snapTo)
    }
    let overBar = false
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      document.body.classList.remove('desk-dragging', 'desk-drop-bar')
      delete el.dataset.drag
      drawGuides(null, [])
      makeRoom(null, others, false)
      if (!started) return
      // Dropped on the top bar: it goes away into the bar, and comes back from there where it was.
      if (overBar) {
        putAway(id, { ...s0 })
        return
      }
      if (mode !== 'move') return
      // A short glide in the direction you threw it, unless a magnet holds that side.
      let end = { ...cur }
      const first = trail[0]
      const dt = first ? ev.timeStamp - first.t : 0
      if (!ev.shiftKey && first && dt > 0 && dt < 160) {
        const cap = (v: number) => Math.max(-90, Math.min(90, v))
        const vx = (ev.clientX - first.x) / dt
        const vy = (ev.clientY - first.y) / dt
        if (stuck.x === null && Math.abs(vx) > 0.6) end.x += cap(vx * 110)
        if (stuck.y === null && Math.abs(vy) > 0.6) end.y += cap(vy * 110)
        if (end.x !== cur.x || end.y !== cur.y) {
          const sn = snapMove(end, snapTo)
          end = { ...end, x: Math.max(-end.w + 120, sn.x), y: Math.max(0, sn.y) }
        }
      }
      // Dropped into a gap between boxes: it takes the gap's size.
      const fit = ev.shiftKey ? null : fitGap(end, others)
      if (fit) return glide(id, fit)
      end = { ...end, ...pick(keepOnScreen({ k: end }).k) }
      // Boxes that ended up mostly under this one slide aside, just far enough.
      const pushes = settleAround(end, others).map(([k, r]) => [k, pick(keepOnScreen({ k: r }).k)] as [string, Rect])
      if (end.x !== cur.x || end.y !== cur.y) glide(id, end)
      for (const [k, r] of pushes) glide(k, r)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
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
      {!locked &&
        ['t', 'r', 'b', 'l'].map((m) => (
          <div key={m} className={`win-mv win-mv-${m}`} onPointerDown={(e) => drag(e, 'move')} title={closable ? `Drag to move ${title}; drop it on the top bar to put it away` : `Drag to move ${title}`} />
        ))}
      <div className="win-body" ref={body}>
        {children}
      </div>
      {!locked && ['t', 'l', 'r', 'b', 'tl', 'tr', 'bl', 'br'].map((m) => <div key={m} className={`win-rs win-rs-${m}`} onPointerDown={(e) => drag(e, m)} />)}
    </div>
  )
}

/** The desk: dotted background, as tall as the windows on it. */
export function Desk({ children }: { children: ReactNode }) {
  const wins = useDesk((s) => s.wins)
  // The horizontal default is worked out for this screen the first time the desk shows.
  useLayoutEffect(() => {
    const d = useDesk.getState()
    if (d.layoutName === HORIZONTAL && Object.keys(d.wins).length === 0) useDesk.setState({ wins: horizontalWins(), view: currentView() })
    else if (d.view) useDesk.setState({ wins: keepOnScreen(rescale(d.wins, d.view)), view: currentView() })
    else useDesk.setState({ wins: keepOnScreen(d.wins), view: currentView() })
    // Any monitor, any window size: the boxes stretch with the screen.
    let t = 0
    const onResize = () => {
      clearTimeout(t)
      t = window.setTimeout(() => {
        const s = useDesk.getState()
        if (s.view) useDesk.setState({ wins: keepOnScreen(rescale(s.wins, s.view)), view: currentView() })
      }, 120)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const avail = useSyncExternalStore(availWins.subscribe, availWins.snapshot)
  const on = new Set(avail.split(','))
  // Only boxes that show something count: an empty one doesn't stretch the page.
  const h = Math.max(0, ...Object.entries(wins).filter(([k, w]) => (on.has(k) || k === 'bar') && !w.hidden && w.x !== undefined).map(([, w]) => w.y! + w.h!)) + 12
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
        {name || HORIZONTAL} <span aria-hidden>▾</span>
      </button>
      <button
        className={`dock-lock ${locked ? 'on' : ''}`}
        onClick={() => d.setLocked(!locked)}
        aria-pressed={locked}
        title={locked ? 'Locked: nothing moves. Click to unlock and move boxes' : 'Unlocked: drag boxes by their top edge. Click to lock'}
      >
        {locked ? '🔒' : '🔓'}
      </button>
      <button
        className="dock-lock dock-sort"
        onClick={() => {
          pinAll()
          const now = useDesk.getState().wins
          const next = sortedWins(now, shown)
          for (const [k, r] of Object.entries(next)) if (r !== now[k] && r.x !== undefined) glide(k, r)
        }}
        title="Auto sort: line up the boxes neatly so they fill the screen"
        aria-label="Auto sort"
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
          <rect x="1" y="1" width="5" height="5" rx="1.2" fill="currentColor" />
          <rect x="8" y="1" width="5" height="5" rx="1.2" fill="currentColor" />
          <rect x="1" y="8" width="12" height="5" rx="1.2" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <div className="dock-menu" role="menu">
          <div className="dock-menu-label">Boxes</div>
          {WINDOWS.filter((w) => w.id !== 'bar' && on.has(w.id)).map((w) => {
            const hidden = !!wins[w.id]?.hidden
            return (
              <button key={w.id} role="menuitemcheckbox" aria-checked={!hidden} className="dock-menu-item" onClick={() => (hidden ? d.show(w.id) : putAway(w.id))} title={hidden ? `Bring ${w.title} back` : `Put ${w.title} away`}>
                <span className="dock-check">{hidden ? '' : '✓'}</span>
                {w.title}
              </button>
            )
          })}
          <div className="dock-menu-sep" />
          <div className="dock-menu-label">Layouts</div>
          {[HORIZONTAL, ...Object.keys(layouts).filter((n) => !isBuiltIn(n))].map((n) => (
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
              const n = window.prompt('Name this layout', name && !isBuiltIn(name) ? name : 'My layout')?.trim()
              if (n) useDesk.getState().saveLayout(n)
            }}
          >
            <span className="dock-check" />
            Save this layout…
          </button>
          {name && !isBuiltIn(name) && layouts[name] && (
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
