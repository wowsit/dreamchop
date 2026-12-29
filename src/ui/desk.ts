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
/** The first saved layout: everything where it was at the start (can't be deleted). */
export const ORIGINAL = 'Original'
/** The default layout: boxes side by side across the screen, worked out for its size. */
export const HORIZONTAL = 'Horizontal'
const BUILT_IN = [HORIZONTAL, ORIGINAL]
export const isBuiltIn = (n: string) => BUILT_IN.includes(n)

/** Boxes side by side: library, song and pads on top; playlist and output/mixer below; the rest under. */
export function horizontalWins(): Wins {
  const desk = document.querySelector('.desk')?.getBoundingClientRect()
  const left = desk ? desk.left + window.scrollX : 0
  const W = Math.max(900, document.documentElement.clientWidth - 24)
  const H = Math.max(640, window.innerHeight)
  const G = 10
  const x0 = 12 - left
  const top = 64
  const h1 = Math.round((H - top - 12) * 0.5)
  const h2 = H - top - 12 - h1 - G
  const col = (f: number) => Math.round((W - 2 * G) * f)
  const libW = col(0.22)
  const songW = col(0.42)
  const padW = W - libW - songW - 2 * G
  const plW = Math.round((W - G) * 0.72)
  const sideW = W - plW - G
  const y2 = top + h1 + G
  const y3 = y2 + h2 + G
  return {
    bar: { x: x0, y: 6, w: W, h: 48 },
    library: { x: x0, y: top, w: libW, h: h1 },
    song: { x: x0 + libW + G, y: top, w: songW, h: h1 },
    pads: { x: x0 + libW + songW + 2 * G, y: top, w: padW, h: h1 },
    playlist: { x: x0, y: y2, w: plW, h: h2 },
    output: { x: x0 + plW + G, y: y2, w: sideW, h: 170 },
    mixer: { x: x0 + plW + G, y: y2 + 170 + G, w: sideW, h: Math.max(160, h2 - 170 - G) },
    beat: { x: x0, y: y3, w: Math.round(W * 0.6), h: 420 },
    clip: { x: x0 + Math.round(W * 0.6) + G, y: y3, w: W - Math.round(W * 0.6) - G, h: 200 },
    automation: { x: x0 + Math.round(W * 0.6) + G, y: y3 + 200 + G, w: W - Math.round(W * 0.6) - G, h: 210 },
  }
}
type Saved = { wins: Wins; order: string[]; layouts: Record<string, Wins>; locked: boolean; layoutName: string }
function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null
    if (s?.wins) {
      // Once: the old default (nothing moved) becomes the new horizontal default.
      const fresh = !(s as { v?: number }).v && Object.keys(s.wins).length === 0
      return { wins: s.wins, order: s.order ?? [], layouts: { ...(s.layouts ?? {}), [HORIZONTAL]: {}, [ORIGINAL]: {} }, locked: s.locked ?? true, layoutName: fresh ? HORIZONTAL : (s.layoutName ?? ORIGINAL) }
    }
  } catch {
    /* fall back to the default */
  }
  return { wins: {}, order: [], layouts: { [HORIZONTAL]: {}, [ORIGINAL]: {} }, locked: true, layoutName: HORIZONTAL }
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
    if (w?.hidden) get().front(id)
  },
  show: (id) => {
    get().place(id, { hidden: false })
    get().front(id)
  },
  reset: () => set({ wins: horizontalWins(), order: [], layoutName: HORIZONTAL }),
  saveLayout: (name) => !isBuiltIn(name) && set({ layouts: { ...get().layouts, [name]: structuredClone(get().wins) }, layoutName: name }),
  useLayout: (name) => {
    if (name === HORIZONTAL) return set({ wins: horizontalWins(), layoutName: name })
    const l = get().layouts[name]
    if (l) set({ wins: structuredClone(l), layoutName: name })
  },
  deleteLayout: (name) => {
    if (isBuiltIn(name)) return
    const l = { ...get().layouts }
    delete l[name]
    set({ layouts: l, layoutName: HORIZONTAL })
  },
  setLocked: (v) => set({ locked: v }),
}))

useDesk.subscribe((s) => localStorage.setItem(KEY, JSON.stringify({ wins: s.wins, order: s.order, layouts: s.layouts, locked: s.locked, layoutName: s.layoutName, v: 2 })))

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
  return p
}
