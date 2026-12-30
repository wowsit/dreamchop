import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { COLS, GAP, MIN_H, WINDOWS, useDeck, winDef, type Group, type Spot, type WinDef } from '../ui/deck'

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
  const spots = useDeck((s) => s.spots)
  return (
    <div className="dd-list">
      {GROUPS.map((g) => (
        <div className="dd-group" key={g}>
          <span>{g}</span>
          {WINDOWS.filter((w) => w.group === g && available(w.id)).map((w) => {
            const on = spots.some((s) => s.id === w.id)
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
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div className={`dd-slot ${choosing ? 'choosing' : ''}`} ref={ref} style={{ height: spot.h }}>
      {!locked && (
        <button
          className="dd-light small"
          title="Remove this space"
          aria-label="Remove this space"
          onClick={() => {
            // The neighbor on the same row takes the room.
            const el = ref.current?.closest('[data-spot]') as HTMLElement | null
            const sibs = [...(el?.parentElement?.children ?? [])] as HTMLElement[]
            const i = sibs.indexOf(el!)
            const same = (x?: HTMLElement) => x && Math.abs(x.offsetTop - el!.offsetTop) < 4 && x.dataset.spot
            const grow = same(sibs[i - 1]) || same(sibs[i + 1]) || undefined
            useDeck.getState().removeSpot(spot.id, grow || undefined)
          }}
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

/** One window: ink outline, header with the close and fill lights, a grip to move it, its name. */
function Window({ def, spot, children, fixed, onClose }: { def: WinDef; spot: Spot; children: ReactNode; fixed?: boolean; onClose?: () => void }) {
  const locked = useDeck((s) => s.locked)
  const full = useDeck((s) => s.full === def.id)
  const body = useRef<HTMLDivElement>(null)
  const [empty, setEmpty] = useState(false)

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
    if (e.button !== 0) return
    if (fixed) return float(e)
    if (locked || full) return
    const frame = (e.currentTarget as HTMLElement).closest('[data-spot]') as HTMLElement
    const x0 = e.clientX
    const y0 = e.clientY
    const t0 = performance.now()
    let started = false
    let target: HTMLElement | null = null
    let mode: 'swap' | 'before' | 'after' = 'swap'
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0
      const dy = ev.clientY - y0
      // A wobble while clicking isn't a drag: move at least 14px, and either hold a moment or move far.
      const dist = Math.hypot(dx, dy)
      if (!started && (dist < 14 || (performance.now() - t0 < 160 && dist < 48))) return
      if (!started) {
        started = true
        frame.classList.add('lifted')
        document.body.classList.add('deck-dragging')
      }
      frame.style.transform = `translate(${dx}px, ${dy}px)`
      frame.style.pointerEvents = 'none'
      const over = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('[data-spot]') as HTMLElement | null
      const t = over && over !== frame && !over.dataset.fixed ? over : null
      // Middle: trade places. Left or right quarter: go next to it.
      let m: typeof mode = 'swap'
      if (t) {
        const r = t.getBoundingClientRect()
        const x = (ev.clientX - r.left) / r.width
        m = x < 0.25 ? 'before' : x > 0.75 ? 'after' : 'swap'
      }
      if (t !== target || m !== mode) {
        target?.classList.remove('drop', 'drop-l', 'drop-r')
        t?.classList.add(m === 'swap' ? 'drop' : m === 'before' ? 'drop-l' : 'drop-r')
        target = t
        mode = m
      }
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('deck-dragging')
      frame.classList.remove('lifted')
      frame.style.transform = ''
      frame.style.pointerEvents = ''
      target?.classList.remove('drop', 'drop-l', 'drop-r')
      if (started && target) {
        if (mode === 'swap') useDeck.getState().swap(def.id, target.dataset.spot!)
        else useDeck.getState().move(def.id, target.dataset.spot!, mode === 'after')
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** A floating window moves freely, kept on the screen. */
  function float(e: React.PointerEvent) {
    const el = (e.currentTarget as HTMLElement).closest('.deck-float') as HTMLElement
    const r = el.getBoundingClientRect()
    const dx = e.clientX - r.left
    const dy = e.clientY - r.top
    const move = (ev: PointerEvent) => {
      el.style.left = `${Math.max(0, Math.min(window.innerWidth - 120, ev.clientX - dx))}px`
      el.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - dy))}px`
      el.style.right = 'auto'
      el.style.bottom = 'auto'
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('deck-dragging')
    }
    document.body.classList.add('deck-dragging')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** Resizing a floating window: drag any edge or the corner. */
  function floatSize(e: React.PointerEvent, side: 'l' | 'r' | 'b' | 'rb' | 'lb') {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const el = (e.currentTarget as HTMLElement).closest('.deck-float') as HTMLElement
    const win = el.firstElementChild as HTMLElement
    const r = el.getBoundingClientRect()
    el.style.left = `${r.left}px`
    el.style.top = `${r.top}px`
    el.style.right = 'auto'
    el.style.bottom = 'auto'
    const x0 = e.clientX
    const y0 = e.clientY
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0
      const dy = ev.clientY - y0
      if (side.includes('r')) el.style.width = `${Math.max(320, Math.min(window.innerWidth - r.left, r.width + dx))}px`
      if (side.includes('l')) {
        const w = Math.max(320, Math.min(r.right, r.width - dx))
        el.style.width = `${w}px`
        el.style.left = `${r.right - w}px`
      }
      if (side.includes('b')) {
        const h = Math.max(160, Math.min(window.innerHeight - r.top, r.height + dy))
        win.style.height = `${h}px`
        win.style.maxHeight = 'none'
      }
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('deck-dragging')
    }
    document.body.classList.add('deck-dragging')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  function size(e: React.PointerEvent, side: 'r' | 'b' | 'rb') {
    if (e.button !== 0 || locked) return
    e.preventDefault()
    e.stopPropagation()
    const deck = (e.currentTarget as HTMLElement).closest('.deck') as HTMLElement
    const colW = (deck.clientWidth - (COLS - 1) * GAP) / COLS
    const x0 = e.clientX
    const y0 = e.clientY
    const w0 = spot.w
    const h0 = spot.h
    const move = (ev: PointerEvent) => {
      const w = side === 'b' ? w0 : Math.round((w0 * (colW + GAP) + ev.clientX - x0) / (colW + GAP))
      const h = side === 'r' ? h0 : Math.round(h0 + ev.clientY - y0)
      useDeck.getState().resize(def.id, w, h)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('deck-dragging')
    }
    document.body.classList.add('deck-dragging')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <section className={`dd-window bg-${def.bg} ${full ? 'full' : ''}`} style={fixed ? undefined : { height: spot.h }} data-win={def.id} aria-label={def.title}>
      <div
        className="dd-head"
        onPointerDown={(e) => !(e.target as HTMLElement).closest('button, input, select, textarea, [contenteditable]') && grab(e)}
        onDoubleClick={(e) => !(e.target as HTMLElement).closest('button, input, select, textarea, [contenteditable]') && !fixed && useDeck.getState().toggleFull(def.id)}
      >
        {fixed && onClose && <button className="dd-light" onClick={onClose} aria-label={`Close ${def.title}`} title="Close">
            <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
        }
        {!fixed && !locked && (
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
      {fixed && (
        <>
          <span className="dd-rs l" onPointerDown={(e) => floatSize(e, 'l')} />
          <span className="dd-rs r" onPointerDown={(e) => floatSize(e, 'r')} />
          <span className="dd-rs b" onPointerDown={(e) => floatSize(e, 'b')} />
          <span className="dd-rs lb" onPointerDown={(e) => floatSize(e, 'lb')} />
          <span className="dd-rs rb" onPointerDown={(e) => floatSize(e, 'rb')} />
        </>
      )}
      {!locked && !full && !fixed && (
        <>
          <span className="dd-rs r" onPointerDown={(e) => size(e, 'r')} />
          <span className="dd-rs b" onPointerDown={(e) => size(e, 'b')} />
          <span className="dd-rs rb" onPointerDown={(e) => size(e, 'rb')} />
        </>
      )}
    </section>
  )
}

/**
 * The deck: windows in a 12-column grid, each in its own spot. Spots are packed row by row.
 * `content` gives each window's inside; `available` says which windows can be opened now.
 */
export function Deck({ content, available, extra }: { content: (id: string) => ReactNode; available: (id: string) => boolean; extra?: { def: WinDef; node: ReactNode; h: number; onClose?: () => void } | null }) {
  const spots0 = useDeck((s) => s.spots)
  const full = useDeck((s) => s.full)
  const span = (h: number) => Math.ceil((h + GAP) / 2)
  const [vh, setVh] = useState(window.innerHeight)
  useLayoutEffect(() => {
    const on = () => setVh(window.innerHeight)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  // Everything fits on the screen: rows (packed left to right) shrink together when they are too tall.
  const top = (document.querySelector('.topdeck') as HTMLElement | null)?.offsetHeight ?? 150
  const room = vh - top - 20 - 10
  let used = 0
  let row = 0
  let rowH = 0
  for (const s of spots0) {
    if (row + s.w > COLS) {
      used += rowH + GAP
      row = 0
      rowH = 0
    }
    row += s.w
    rowH = Math.max(rowH, s.h)
  }
  used += rowH
  const k = used > room ? room / used : 1
  const spots = k < 1 ? spots0.map((s) => ({ ...s, h: Math.max(MIN_H * 0.7, Math.floor(s.h * k - GAP * (1 - k))) })) : spots0

  if (full && winDef(full)) {
    const h = Math.max(MIN_H, window.innerHeight - 178)
    return (
      <main className="deck full">
        <div className="deck-spot" data-spot={full} style={{ gridColumn: `span ${COLS}`, gridRow: `span ${span(h)}` }}>
          <Window def={winDef(full)!} spot={{ id: full, w: COLS, h }}>
            {content(full)}
          </Window>
        </div>
      </main>
    )
  }
  return (
    <main className="deck">
      {spots.map((s) => (
        <div key={s.id} className="deck-spot" data-spot={s.id} style={{ gridColumn: `span ${s.w}`, gridRow: `span ${span(s.h)}` }}>
          {s.slot ? (
            <Slot spot={s} available={available} />
          ) : (
            <Window def={winDef(s.id)!} spot={s}>
              {content(s.id)}
            </Window>
          )}
        </div>
      ))}
      {extra && (
        <div className="deck-float" data-spot={extra.def.id} data-fixed="1">
          <Window def={extra.def} spot={{ id: extra.def.id, w: COLS, h: extra.h }} fixed onClose={extra.onClose}>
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
