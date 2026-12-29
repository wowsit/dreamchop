import { create } from 'zustand'

/**
 * The desk: every box can be dragged out of the normal page and placed, resized and hidden freely.
 * A box nobody moved stays in the page like before (the default layout). Where they are is kept
 * in this browser (not in the project), with named layouts you can switch.
 */

/** x/y/w/h set = floating at that spot; not set = in the page like before. */
export type WinState = { x?: number; y?: number; w?: number; h?: number; hidden?: boolean; max?: boolean }
export type Wins = Record<string, WinState>

export const WINDOWS: { id: string; title: string }[] = [
  { id: 'bar', title: 'Top bar' },
  { id: 'library', title: 'Library' },
  { id: 'song', title: 'Song' },
  { id: 'pads', title: 'Pads' },
  { id: 'beat', title: 'Beat editor' },
  { id: 'playlist', title: 'Playlist' },
  { id: 'clip', title: 'Clip' },
  { id: 'automation', title: 'Automation' },
  { id: 'mixer', title: 'Mixer' },
  { id: 'output', title: 'Output' },
]

const KEY = 'dreamchop.desk2'
/** The default layout: boxes side by side across the screen, worked out for its size. */
export const HORIZONTAL = 'Horizontal'
const BUILT_IN = [HORIZONTAL]
export const isBuiltIn = (n: string) => BUILT_IN.includes(n)

/** The screen the boxes are placed for: its width, height and where the desk starts. */
export type View = { w: number; h: number; left: number }
export function currentView(): View {
  const desk = document.querySelector('.desk')?.getBoundingClientRect()
  return { w: document.documentElement.clientWidth, h: window.innerHeight, left: desk ? desk.left + window.scrollX : 0 }
}

const TOP = 64 // below the top bar
const G = 10 // gap between boxes

/** Boxes side by side: library, song, pads and a small output on top; the playlist across the bottom; the rest under it. */
export function horizontalWins(v: View = currentView()): Wins {
  const W = Math.max(900, v.w - 24)
  const H = Math.max(640, v.h)
  const x0 = 12 - v.left
  const h1 = Math.round((H - TOP - 12 - G) * 0.52)
  const h2 = H - TOP - 12 - G - h1
  const outW = 150
  const rest = W - outW - 3 * G
  const libW = Math.round(rest * 0.24)
  const songW = Math.round(rest * 0.42)
  const padW = rest - libW - songW
  const y2 = TOP + h1 + G
  const y3 = y2 + h2 + G
  const half = Math.round((W - G) / 2)
  return {
    bar: { x: x0, y: 6, w: W, h: 48 },
    library: { x: x0, y: TOP, w: libW, h: h1 },
    song: { x: x0 + libW + G, y: TOP, w: songW, h: h1 },
    pads: { x: x0 + libW + songW + 2 * G, y: TOP, w: padW, h: h1 },
    output: { x: x0 + W - outW, y: TOP, w: outW, h: h1 },
    playlist: { x: x0, y: y2, w: W, h: h2 },
    beat: { x: x0, y: y3, w: half, h: 420 },
    mixer: { x: x0 + half + G, y: y3, w: W - half - G, h: 420 },
    clip: { x: x0, y: y3 + 420 + G, w: half, h: 220 },
    automation: { x: x0 + half + G, y: y3 + 420 + G, w: W - half - G, h: 220 },
  }
}

/**
 * Auto sort: the boxes on screen in tidy rows that fill the screen, with no gaps or overlaps.
 * Each box keeps its share of the width and each row its share of the height.
 */
const ROWS = [['library', 'song', 'pads', 'output'], ['playlist'], ['beat', 'mixer'], ['clip', 'automation']]
export function sortedWins(wins: Wins, visible: (id: string) => boolean, v: View = currentView()): Wins {
  const W = Math.max(600, v.w - 24)
  const x0 = 12 - v.left
  const H = Math.max(400, v.h - TOP - 12)
  const on = (id: string) => !wins[id]?.hidden && visible(id)
  // anything on screen that isn't in a row gets a row of its own
  const known = new Set(ROWS.flat())
  const extra = Object.keys(wins).filter((id) => id !== 'bar' && !known.has(id) && on(id))
  const rows = [...ROWS, ...extra.map((id) => [id])].map((r) => r.filter(on)).filter((r) => r.length)
  if (!rows.length) return wins
  const size = (id: string, k: 'w' | 'h', d: number) => wins[id]?.[k] ?? d
  const want = rows.map((r) => Math.max(...r.map((id) => size(id, 'h', 300))))
  const free = H - G * (rows.length - 1)
  const sum = want.reduce((a, b) => a + b, 0)
  const hs = want.map((h) => Math.max(220, Math.round(sum > 0 ? (h / sum) * free : free / rows.length)))
  const out: Wins = { ...wins }
  if (wins.bar?.x !== undefined) out.bar = { ...wins.bar, x: x0, y: 6, w: W, h: 48 }
  let y = TOP
  rows.forEach((r, i) => {
    const room = W - G * (r.length - 1)
    // the small output box keeps its width; the others share the rest
    const fixed = r.filter((id) => id === 'output')
    const flex = r.filter((id) => id !== 'output')
    const fixedW = fixed.reduce((a, id) => a + Math.min(220, size(id, 'w', 150)), 0)
    const total = flex.reduce((a, id) => a + size(id, 'w', 400), 0) || 1
    let x = x0
    r.forEach((id, j) => {
      const last = j === r.length - 1
      const w = id === 'output' ? Math.min(220, size(id, 'w', 150)) : last ? x0 + W - x : Math.round((size(id, 'w', 400) / total) * (room - fixedW))
      out[id] = { ...out[id], x, y, w, h: hs[i] }
      x += w + G
    })
    y += hs[i] + G
  })
  return out
}

/** Every box fully on screen sideways (and not above the top), so none can get lost. */
export function keepOnScreen(wins: Wins, v: View = currentView()): Wins {
  const L = 12 - v.left
  const R = v.w - 12 - v.left
  let changed = false
  const out: Wins = {}
  for (const [id, w] of Object.entries(wins)) {
    if (w.x === undefined) {
      out[id] = w
      continue
    }
    const nw = Math.min(w.w!, R - L)
    const nx = Math.max(L, Math.min(R - nw, w.x))
    const ny = Math.max(0, Math.min(4000, w.y!))
    if (nw !== w.w || nx !== w.x || ny !== w.y) changed = true
    out[id] = { ...w, x: nx, y: ny, w: nw }
  }
  return changed ? out : wins
}

/** Stretch boxes placed for one screen onto another, keeping their proportions. */
export function rescale(wins: Wins, from: View, to: View = currentView()): Wins {
  const kx = (to.w - 24) / Math.max(1, from.w - 24)
  const ky = (to.h - TOP - 12) / Math.max(1, from.h - TOP - 12)
  if (Math.abs(kx - 1) < 0.005 && Math.abs(ky - 1) < 0.005 && Math.abs(to.left - from.left) < 1) return wins
  const out: Wins = {}
  for (const [id, w] of Object.entries(wins)) {
    if (w.x === undefined) {
      out[id] = w
      continue
    }
    const px = w.x + from.left // on the page
    const nx = 12 + (px - 12) * kx - to.left
    const nw = Math.max(id === 'output' ? 120 : 220, w.w! * kx)
    if (id === 'bar') {
      out[id] = { ...w, x: nx, w: nw }
      continue
    }
    const ny = w.y! < TOP ? w.y! : TOP + (w.y! - TOP) * ky
    out[id] = { ...w, x: Math.round(nx), y: Math.round(ny), w: Math.round(nw), h: Math.round(Math.max(120, w.h! * ky)) }
  }
  return out
}

type Saved = { wins: Wins; order: string[]; layouts: Record<string, Wins>; locked: boolean; layoutName: string; view?: View; views?: Record<string, View> }
function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null
    if (s?.wins) {
      // The old single-column layout is gone: nothing moved, or "Original" picked, means the horizontal one.
      const layouts = { ...(s.layouts ?? {}) }
      delete layouts.Original
      const old = Object.keys(s.wins).length === 0 || !s.layoutName || s.layoutName === 'Original'
      return { ...s, wins: old ? {} : s.wins, order: s.order ?? [], layouts: { ...layouts, [HORIZONTAL]: {} }, locked: s.locked ?? true, layoutName: old ? HORIZONTAL : s.layoutName, views: s.views ?? {} }
    }
  } catch {
    /* fall back to the default */
  }
  return { wins: {}, order: [], layouts: { [HORIZONTAL]: {} }, locked: true, layoutName: HORIZONTAL, views: {} }
}

type Desk = Saved & {
  front: (id: string) => void
  place: (id: string, p: Partial<WinState>) => void
  toggle: (id: string) => void
  show: (id: string) => void
  reset: () => void
  saveLayout: (name: string) => void
  useLayout: (name: string) => void
  deleteLayout: (name: string) => void
  setLocked: (v: boolean) => void
}

export const useDesk = create<Desk>((set, get) => ({
  ...load(),
  front: (id) => {
    const o = get().order
    if (o[o.length - 1] !== id) set({ order: [...o.filter((x) => x !== id), id] })
  },
  place: (id, p) => set({ wins: { ...get().wins, [id]: { ...get().wins[id], ...p } } }),
  toggle: (id) => {
    const w = get().wins[id]
    get().place(id, { hidden: !w?.hidden })
    if (w?.hidden) set({ wins: keepOnScreen(get().wins) })
    if (w?.hidden) get().front(id)
  },
  show: (id) => {
    get().place(id, { hidden: false })
    set({ wins: keepOnScreen(get().wins) })
    get().front(id)
  },
  reset: () => set({ wins: horizontalWins(), order: [], layoutName: HORIZONTAL, view: currentView() }),
  saveLayout: (name) => !isBuiltIn(name) && set({ layouts: { ...get().layouts, [name]: structuredClone(get().wins) }, views: { ...get().views, [name]: currentView() }, layoutName: name }),
  useLayout: (name) => {
    if (name === HORIZONTAL) return set({ wins: horizontalWins(), layoutName: name, view: currentView() })
    const l = get().layouts[name]
    const from = get().views?.[name]
    if (l) set({ wins: keepOnScreen(from ? rescale(structuredClone(l), from) : structuredClone(l)), layoutName: name, view: currentView() })
  },
  deleteLayout: (name) => {
    if (isBuiltIn(name)) return
    const l = { ...get().layouts }
    delete l[name]
    set({ layouts: l, layoutName: HORIZONTAL })
  },
  setLocked: (v) => set({ locked: v }),
}))

useDesk.subscribe((s) => localStorage.setItem(KEY, JSON.stringify({ wins: s.wins, order: s.order, layouts: s.layouts, locked: s.locked, layoutName: s.layoutName, view: s.view, views: s.views, v: 3 })))

/**
 * Pin every box that still sits in the page at the spot where it is now. Done before anything
 * moves, so moving one box never makes the others jump (no "picture in a Word document").
 */
export function pinAll() {
  const desk = document.querySelector('.desk')
  if (!desk) return
  const d = desk.getBoundingClientRect()
  const wins = { ...useDesk.getState().wins }
  let changed = false
  document.querySelectorAll<HTMLElement>('.win.flow[data-win]').forEach((el) => {
    if (el.style.display === 'none') return
    const r = el.getBoundingClientRect()
    const id = el.dataset.win!
    wins[id] = { ...wins[id], x: r.left - d.left, y: r.top - d.top, w: r.width, h: r.height }
    changed = true
  })
  if (changed) useDesk.setState({ wins })
}

/** Windows that are there and have something to show (Clip only while a clip is open, …). */
const avail = new Set<string>()
const listeners = new Set<() => void>()
export const availWins = {
  set(id: string, on: boolean) {
    if (on === avail.has(id)) return
    if (on) avail.add(id)
    else avail.delete(id)
    listeners.forEach((f) => f())
  },
  subscribe(f: () => void) {
    listeners.add(f)
    return () => void listeners.delete(f)
  },
  snapshot: () => [...avail].sort().join(),
}

// ---------- snapping and joining ----------
export type Rect = { x: number; y: number; w: number; h: number }
const SNAP = 12
const rectOf = (w?: WinState): Rect | null => (w && w.x !== undefined && !w.hidden ? { x: w.x, y: w.y!, w: w.w!, h: w.h! } : null)
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0)

/** Which sides of a another window touches (shared edge, gap under 2 px). */
function sidesTouched(a: Rect, b: Rect): string {
  let s = ''
  const v = overlap(a.y, a.y + a.h, b.y, b.y + b.h) > 8
  const h = overlap(a.x, a.x + a.w, b.x, b.x + b.w) > 8
  if (v && Math.abs(b.x + b.w - a.x) < 2) s += 'l'
  if (v && Math.abs(a.x + a.w - b.x) < 2) s += 'r'
  if (h && Math.abs(b.y + b.h - a.y) < 2) s += 't'
  if (h && Math.abs(a.y + a.h - b.y) < 2) s += 'b'
  return s
}

/** The sides of a window that are joined to others, e.g. "lb". */
export function joinsOf(id: string, wins: Wins, visible: (id: string) => boolean = () => true): string {
  const a = rectOf(wins[id])
  if (!a) return ''
  const out = new Set<string>()
  for (const [k, w] of Object.entries(wins)) {
    const b = k !== id && visible(k) ? rectOf(w) : null
    if (b) for (const c of sidesTouched(a, b)) out.add(c)
  }
  return [...out].sort().join('')
}

/** Every window joined to this one (directly or through others): they move as one. */
export function groupOf(id: string, wins: Wins, visible: (id: string) => boolean = () => true): string[] {
  const seen = new Set([id])
  const todo = [id]
  while (todo.length) {
    const a = rectOf(wins[todo.pop()!])
    if (!a) continue
    for (const [k, w] of Object.entries(wins)) {
      const b = !seen.has(k) && visible(k) ? rectOf(w) : null
      if (b && sidesTouched(a, b)) {
        seen.add(k)
        todo.push(k)
      }
    }
  }
  return [...seen]
}

/** Pull a moving rectangle onto nearby window edges (touching them, or lining up with them). */
export function snapMove(r: Rect, others: Rect[]): { x: number; y: number } {
  let bx = { d: SNAP + 1, v: r.x }
  let by = { d: SNAP + 1, v: r.y }
  for (const o of others) {
    const nearV = overlap(r.y, r.y + r.h, o.y - SNAP, o.y + o.h + SNAP) > 0
    const nearH = overlap(r.x, r.x + r.w, o.x - SNAP, o.x + o.w + SNAP) > 0
    if (nearV)
      for (const [mine, target] of [
        [r.x, o.x + o.w],
        [r.x + r.w, o.x],
        [r.x, o.x],
        [r.x + r.w, o.x + o.w],
      ]) {
        const d = Math.abs(target - mine)
        if (d < bx.d) bx = { d, v: r.x + target - mine }
      }
    if (nearH)
      for (const [mine, target] of [
        [r.y, o.y + o.h],
        [r.y + r.h, o.y],
        [r.y, o.y],
        [r.y + r.h, o.y + o.h],
      ]) {
        const d = Math.abs(target - mine)
        if (d < by.d) by = { d, v: r.y + target - mine }
      }
  }
  return { x: bx.v, y: by.v }
}

/** Pull the edges being resized onto nearby window edges. */
export function snapResize(r: Rect, mode: string, others: Rect[]): Rect {
  const p = { ...r }
  const pick = (v: number, list: number[]) => list.reduce((b, t) => (Math.abs(t - v) < Math.abs(b - v) && Math.abs(t - v) <= SNAP ? t : b), v)
  const xs = others.flatMap((o) => [o.x, o.x + o.w])
  const ys = others.flatMap((o) => [o.y, o.y + o.h])
  if (mode.includes('r')) p.w = pick(r.x + r.w, xs) - r.x
  if (mode.includes('l')) {
    const nx = pick(r.x, xs)
    p.w = r.w + r.x - nx
    p.x = nx
  }
  if (mode.includes('b')) p.h = pick(r.y + r.h, ys) - r.y
  if (mode.includes('t')) {
    const ny = pick(r.y, ys)
    p.h = r.h + r.y - ny
    p.y = ny
  }
  return p
}
