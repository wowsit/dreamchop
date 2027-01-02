import { create } from 'zustand'
import { recall, remember } from '../project/remember'

/**
 * The deck: every window has its own place on the screen. Making one bigger takes the space only from
 * the windows in its way. When one is closed, the others fill its place. Any window can be locked, and
 * any window can be taken out to float freely above the others.
 */

export type Group = 'Play' | 'Arrange' | 'Sound'
export type WinDef = { id: string; title: string; group: Group; icon: string; bg: 'surface' | 'paper' | 'pads' }

/** 16 × 16 line icons (1.6 wide, round ends). */
export const WINDOWS: WinDef[] = [
  { id: 'pads', title: 'Pads', group: 'Play', bg: 'pads', icon: 'M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z' },
  { id: 'padset', title: 'Pad settings', group: 'Play', bg: 'surface', icon: 'M14 8A6 6 0 1 1 2 8A6 6 0 1 1 14 8ZM8 8l2.8-2.8' },
  { id: 'beat', title: 'Beat editor', group: 'Play', bg: 'surface', icon: 'M2 4h2M6 4h2M10 4h2M2 8h2M10 8h2M6 12h2M12 12h2' },
  { id: 'bass', title: 'Bass', group: 'Play', bg: 'paper', icon: 'M2 5c2-4 4-4 6 0s4 4 6 0M4 12h8' },
  { id: 'playlist', title: 'Playlist', group: 'Arrange', bg: 'paper', icon: 'M2 4h7M5 8h9M2 12h6' },
  { id: 'mixer', title: 'Mixer', group: 'Arrange', bg: 'surface', icon: 'M4 2v12M8 2v12M12 2v12M2.5 10h3M6.5 5h3M10.5 8h3' },
  { id: 'automation', title: 'Automation', group: 'Arrange', bg: 'paper', icon: 'M2 12l4-6 3 3 5-6' },
  { id: 'library', title: 'Library', group: 'Sound', bg: 'surface', icon: 'M3 4h10M3 8h10M3 12h7' },
  { id: 'song', title: 'Song', group: 'Sound', bg: 'paper', icon: 'M2 7v2M5 5v6M8 2v12M11 5v6M14 7v2' },
  { id: 'output', title: 'Output', group: 'Sound', bg: 'surface', icon: 'M2 6h3l4-3v10l-4-3H2zM12 5.5a3.5 3.5 0 0 1 0 5' },
]
/** Shown only while you work on one clip; it takes no spot and leaves no outline. */
export const CLIP_WIN: WinDef = { id: 'clip', title: 'Clip', group: 'Arrange', bg: 'surface', icon: 'M2 4h12v8H2zM5 4v8' }
/** The piano roll: opens over the deck like the clip window. */
export const PIANO_WIN: WinDef = { id: 'piano', title: 'Piano', group: 'Play', bg: 'surface', icon: 'M2 3h12v10H2zM5 3v6M8 3v6M11 3v6M5 9v4M8 9v4M11 9v4' }
export const winDef = (id: string) => WINDOWS.find((w) => w.id === id) ?? (id === 'clip' ? CLIP_WIN : id === 'piano' ? PIANO_WIN : undefined)

export type Rect = { x: number; y: number; w: number; h: number }
/**
 * A spot: a window's place, in parts of the screen area (0…1). Spots never overlap.
 * pin: locked, nothing moves or resizes it.
 */
export type Spot = Rect & { id: string; pin?: boolean }
/** A floating window (px). before: the layout it was taken out of, so it can go back to its place. */
export type Float = Rect & { id: string; pin?: boolean; before?: Spot[] }
export type Side = 'l' | 'r' | 't' | 'b'
/** Smallest size a window can be dragged to, in parts of the screen area. */
export type Min = { w: number; h: number }

export const GAP = 10
const EPS = 1e-4

export const defaultSpots = (): Spot[] => [
  { id: 'pads', x: 0, y: 0, w: 4 / 12, h: 0.5 },
  { id: 'padset', x: 4 / 12, y: 0, w: 5 / 12, h: 0.5 },
  { id: 'library', x: 9 / 12, y: 0, w: 3 / 12, h: 0.5 },
  { id: 'playlist', x: 0, y: 0.5, w: 1, h: 0.5 },
]

/** For drum kits: the beat editor is open from the start, right beside the pads. */
export const drumSpots = (): Spot[] => [
  { id: 'pads', x: 0, y: 0, w: 4 / 12, h: 0.56 },
  { id: 'beat', x: 4 / 12, y: 0, w: 8 / 12, h: 0.56 },
  { id: 'padset', x: 0, y: 0.56, w: 5 / 12, h: 0.44 },
  { id: 'library', x: 5 / 12, y: 0.56, w: 2 / 12, h: 0.44 },
  { id: 'playlist', x: 7 / 12, y: 0.56, w: 5 / 12, h: 0.44 },
]
const START = { song: defaultSpots, drums: drumSpots }

export const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS

/** A rect as start and end along the axis a side moves on, and across it. */
const along = (r: Rect, side: Side) => (side === 'l' || side === 'r' ? { a: r.x, b: r.x + r.w, c: r.y, d: r.y + r.h } : { a: r.y, b: r.y + r.h, c: r.x, d: r.x + r.w })
const withEnds = <T extends Rect>(r: T, side: Side, a: number, b: number): T => (side === 'l' || side === 'r' ? { ...r, x: a, w: b - a } : { ...r, y: a, h: b - a })

/**
 * Move one side of a window to a place (0…1). Only windows in the way change: they give up the
 * space, down to their smallest size, and a locked one stops the side. Moving a side inwards, the
 * windows that sit against it (and nothing else) come along.
 */
export function resizeSide(spots: Spot[], id: string, side: Side, to: number, min: Min): Spot[] {
  const me = spots.find((s) => s.id === id)
  if (!me || me.pin) return spots
  const m = side === 'l' || side === 'r' ? min.w : min.h
  const fwd = side === 'r' || side === 'b'
  const p = along(me, side)
  const edge = fwd ? p.b : p.a
  const small = (s: { a: number; b: number }) => Math.min(m, s.b - s.a)
  const others = spots.filter((s) => s !== me).map((s) => ({ s, q: along(s, side) }))
  const crosses = (q: { c: number; d: number }) => q.c < p.d - EPS && p.c < q.d - EPS
  if (fwd ? to > edge : to < edge) {
    const ahead = others.filter(({ q }) => crosses(q) && (fwd ? q.a >= edge - EPS : q.b <= edge + EPS))
    let e = fwd ? Math.min(1, to) : Math.max(0, to)
    for (const { s, q } of ahead) e = fwd ? Math.min(e, s.pin ? q.a : q.b - small(q)) : Math.max(e, s.pin ? q.b : q.a + small(q))
    if (fwd ? e <= edge : e >= edge) return spots
    return spots.map((s) => {
      if (s === me) return fwd ? withEnds(s, side, p.a, e) : withEnds(s, side, e, p.b)
      const hit = ahead.find((x) => x.s === s)
      if (!hit || (fwd ? hit.q.a >= e : hit.q.b <= e)) return s
      return fwd ? withEnds(s, side, e, hit.q.b) : withEnds(s, side, hit.q.a, e)
    })
  }
  const e = fwd ? Math.max(to, p.a + small(p)) : Math.min(to, p.b - small(p))
  return spots.map((s) => {
    if (s === me) return fwd ? withEnds(s, side, p.a, e) : withEnds(s, side, e, p.b)
    const q = along(s, side)
    const against = !s.pin && Math.abs((fwd ? q.a : q.b) - edge) < EPS && q.c >= p.c - EPS && q.d <= p.d + EPS
    return !against ? s : fwd ? withEnds(s, side, e, q.b) : withEnds(s, side, q.a, e)
  })
}

/** Close a hole: the windows along one of its sides grow into it if they cover that side exactly, else any that can. */
export function fill(spots: Spot[], hole: Rect): Spot[] {
  let best: { side: Side; list: Spot[]; len: number } | null = null
  for (const side of ['l', 'r', 't', 'b'] as Side[]) {
    const h = along(hole, side)
    const list = spots.filter((s) => {
      const q = along(s, side)
      return Math.abs(side === 'l' || side === 't' ? q.b - h.a : q.a - h.b) < EPS && q.c >= h.c - EPS && q.d <= h.d + EPS
    })
    const len = list.reduce((a, s) => a + along(s, side).d - along(s, side).c, 0)
    if (!list.length || list.some((s) => s.pin) || Math.abs(len - (h.d - h.c)) > EPS) continue
    if (!best || len > best.len + EPS) best = { side, list, len }
  }
  if (!best) return spread(spots, hole)
  const { side, list } = best
  const h = along(hole, side)
  return spots.map((s) => {
    if (!list.includes(s)) return s
    const q = along(s, side)
    return side === 'l' || side === 't' ? withEnds(s, side, q.a, h.b) : withEnds(s, side, h.a, q.b)
  })
}

/** Every window beside a hole grows into it as far as nothing is in the way. */
function spread(spots: Spot[], hole: Rect): Spot[] {
  let out = spots
  for (const side of ['l', 'r', 't', 'b'] as Side[])
    for (const { id } of spots) {
      const me = out.find((s) => s.id === id)!
      const q = along(me, side)
      const h = along(hole, side)
      const grows = side === 'l' || side === 't' // it lies before the hole, so its end moves
      if (me.pin || Math.abs(grows ? q.b - h.a : q.a - h.b) > EPS || q.c >= h.d - EPS || q.d <= h.c + EPS) continue
      const next = grows ? withEnds(me, side, q.a, h.b) : withEnds(me, side, h.a, q.b)
      if (!out.some((s) => s !== me && overlaps(s, next))) out = out.map((s) => (s === me ? next : s))
    }
  return out
}

const without = (spots: Spot[], id: string) => {
  const me = spots.find((s) => s.id === id)
  return me ? fill(spots.filter((s) => s !== me), me) : spots
}

/** The half of a place at one side. */
export function half(r: Rect, side: Side): Rect {
  const o = { x: r.x, y: r.y, w: r.w, h: r.h }
  if (side === 'l' || side === 'r') return { ...o, w: r.w / 2, x: side === 'r' ? r.x + r.w / 2 : r.x }
  return { ...o, h: r.h / 2, y: side === 'b' ? r.y + r.h / 2 : r.y }
}
const across: Record<Side, Side> = { l: 'r', r: 'l', t: 'b', b: 't' }

/** Put a window beside another one: that one gives up half its place. */
export function insertAt(spots: Spot[], id: string, target: string, side: Side): Spot[] {
  const me = spots.find((s) => s.id === id)
  const t = spots.find((s) => s.id === target)
  if (!me || !t || me === t || me.pin || t.pin) return spots
  const next = spots.map((s) => (s === me ? { ...s, ...half(t, side) } : s === t ? { ...s, ...half(t, across[side]) } : s))
  return fill(next, me)
}

/** The largest empty place. */
function emptyPlace(spots: Spot[]): Rect | null {
  const xs = [...new Set([0, 1, ...spots.flatMap((s) => [s.x, s.x + s.w])])].sort((a, b) => a - b)
  const ys = [...new Set([0, 1, ...spots.flatMap((s) => [s.y, s.y + s.h])])].sort((a, b) => a - b)
  let best: Rect | null = null
  for (const x of xs)
    for (const y of ys)
      for (const x1 of xs)
        for (const y1 of ys) {
          const r = { x, y, w: x1 - x, h: y1 - y }
          if (r.w < 0.15 || r.h < 0.15 || (best && r.w * r.h <= best.w * best.h) || spots.some((s) => overlaps(s, r))) continue
          best = r
        }
  return best
}

/** Add a window: into empty space, or into half of the largest window that isn't locked. */
export function add(spots: Spot[], id: string): Spot[] {
  const free = emptyPlace(spots)
  if (free) return [...spots, { id, ...free }]
  const big = spots.filter((s) => !s.pin).sort((a, b) => b.w * b.h - a.w * a.h)[0]
  if (!big) return spots
  const side: Side = big.w >= big.h ? 'r' : 'b'
  return [...spots.map((s) => (s === big ? { ...s, ...half(s, across[side]) } : s)), { id, ...half(big, side) }]
}

/** A layout saved as rows (w: of 12 parts, h: a weight), from before windows had their own place. */
export function fromRows(old: { id: string; w: number; h: number }[]): Spot[] {
  const rows: (typeof old)[] = []
  let used = 12
  for (const s of old) {
    if (used + s.w > 12.001) {
      rows.push([])
      used = 0
    }
    rows[rows.length - 1].push(s)
    used += s.w
  }
  const hs = rows.map((r) => Math.max(...r.map((s) => s.h)))
  const all = hs.reduce((a, h) => a + h, 0)
  let y = 0
  return rows.flatMap((r, i) => {
    const sum = r.reduce((a, s) => a + s.w, 0)
    let x = 0
    const out = r.map((s) => {
      const spot: Spot = { id: s.id, x, y, w: s.w / sum, h: hs[i] / all }
      x += spot.w
      return spot
    })
    y += hs[i] / all
    return out
  })
}

const KEY = 'dreamchop.deck4'
/** Songs and drum kits have a layout each. */
export type Kind = 'song' | 'drums'
type Layout = { spots: Spot[]; floats: Float[] }
/** Saved: the songs' layout, and the drum kits' one beside it. */
type Saved = Layout & { locked: boolean; drums?: Layout }

const known = (x: { id: string }) => !!winDef(x.id)
const isRect = (r: Rect) => [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w > 0 && r.h > 0
const sound = (l: Spot[]) => l.every((s, i) => isRect(s) && s.x > -EPS && s.y > -EPS && s.x + s.w < 1 + EPS && s.y + s.h < 1 + EPS && !l.some((o, k) => k > i && overlaps(s, o)))

function loadDrums(s: Partial<Saved>): Layout {
  const { spots, floats } = s.drums ?? {}
  if (!Array.isArray(spots) || !spots.every(known) || !sound(spots)) return { spots: drumSpots(), floats: [] }
  return { spots, floats: (floats ?? []).filter((f) => known(f) && isRect(f)) }
}

function load(): Required<Saved> {
  for (const key of [KEY, 'dreamchop.deck3', 'dreamchop.deck2']) {
    try {
      const s = recall<Partial<Saved> | null>(key, null)
      if (!Array.isArray(s?.spots)) continue
      // Outlines that closed windows used to leave are filled by the windows beside them.
      const all = key === KEY ? s.spots : fromRows(s.spots)
      const spots = all.filter((x) => !known(x)).reduce((l, x) => without(l, x.id), all)
      const floats = (s.floats ?? []).filter((f) => known(f) && isRect(f)).map((f) => (key === KEY ? f : { ...f, before: undefined }))
      if ((key === KEY || spots.length || floats.length) && sound(spots)) return { spots, floats, locked: !!s.locked, drums: loadDrums(s) }
    } catch {
      /* the next one */
    }
  }
  return { spots: defaultSpots(), floats: [], locked: false, drums: { spots: drumSpots(), floats: [] } }
}

const rectOf = ({ x, y, w, h }: Rect): Rect => ({ x, y, w, h })
/** The layout a window was taken out of (before), if nothing else changed since. */
const backTo = (spots: Spot[], id: string, before: Spot[] | undefined) => (before && JSON.stringify(without(before, id)) === JSON.stringify(spots) ? before : null)
/** The layout from before each window was closed, so opening it again undoes that. */
const closed = new Map<string, Spot[]>()

type Deck = Layout & {
  locked: boolean
  /** Whose layout is on screen, and the other one, waiting. */
  kind: Kind
  other: Layout
  /** Switch between the songs' and the drum kits' layout. */
  show: (kind: Kind) => void
  /** The window filling the screen, if any. */
  full: string | null
  close: (id: string) => void
  /** Open a window: where it was, else into empty space or half of the largest window. One that floats comes to the front. */
  open: (id: string) => void
  /** Two windows trade places; the places keep their size. */
  swap: (a: string, b: string) => void
  move: (id: string, target: string, side: Side) => void
  setSpots: (spots: Spot[]) => void
  /** Lock one window where it is, or let it go. */
  pin: (id: string) => void
  /** Take a window out, to float at this place (px). */
  float: (id: string, at: Rect) => void
  setFloat: (id: string, at: Rect) => void
  /** Open a window that needs room: large, above the others, until you put it into the layout. On phones it fills the screen. */
  popOut: (id: string) => void
  front: (id: string) => void
  /** Put a floating window back into the layout. */
  dock: (id: string) => void
  toggleFull: (id: string) => void
  setLocked: (v: boolean) => void
  reset: () => void
}

export const isOpen = (d: Pick<Deck, 'spots' | 'floats'>, id: string) => d.spots.some((s) => s.id === id) || d.floats.some((f) => f.id === id)

const { drums, ...first } = load()
export const useDeck = create<Deck>((set, get) => ({
  ...first,
  kind: 'song',
  other: drums,
  show: (kind) => {
    const { kind: now, spots, floats, other } = get()
    if (kind === now) return
    closed.clear()
    set({ kind, ...other, other: { spots, floats }, full: null })
  },
  full: null,
  close: (id) => {
    const { spots, floats, full } = get()
    if (spots.some((s) => s.id === id)) closed.set(id, spots)
    set({ spots: without(spots, id), floats: floats.filter((f) => f.id !== id), full: full === id ? null : full })
  },
  open: (id) => {
    const { spots, floats } = get()
    if (floats.some((f) => f.id === id)) return get().front(id)
    if (spots.some((s) => s.id === id)) return
    set({ spots: backTo(spots, id, closed.get(id)) ?? add(spots, id) })
  },
  swap: (a, b) => {
    const { spots } = get()
    const sa = spots.find((s) => s.id === a)
    const sb = spots.find((s) => s.id === b)
    if (!sa || !sb || sa.pin || sb.pin) return
    set({ spots: spots.map((s) => (s === sa ? { ...s, ...rectOf(sb) } : s === sb ? { ...s, ...rectOf(sa) } : s)) })
  },
  move: (id, target, side) => set({ spots: insertAt(get().spots, id, target, side) }),
  setSpots: (spots) => set({ spots }),
  pin: (id) => {
    const turn = <T extends { id: string; pin?: boolean }>(l: T[]) => l.map((s) => (s.id === id ? { ...s, pin: !s.pin } : s))
    set({ spots: turn(get().spots), floats: turn(get().floats) })
  },
  float: (id, at) => {
    const { spots, floats } = get()
    if (!spots.some((s) => s.id === id)) return
    set({ spots: without(spots, id), floats: [...floats, { id, ...at, before: spots }] })
  },
  setFloat: (id, at) => set({ floats: get().floats.map((f) => (f.id === id ? { ...f, ...at } : f)) }),
  popOut: (id) => {
    const { spots, floats, full } = get()
    if (innerWidth <= 760) return set({ floats: isOpen({ spots, floats }, id) ? floats : [...floats, { id, x: 0, y: 0, w: innerWidth, h: innerHeight }], full: id })
    if (full && full !== id) set({ full: null })
    if (isOpen({ spots, floats }, id)) return get().front(id)
    const w = Math.min(1120, innerWidth - 40)
    const h = Math.min(700, innerHeight - 90)
    set({ floats: [...floats, { id, w, h, x: Math.round((innerWidth - w) / 2), y: Math.round((innerHeight - h) / 2) + 20 }] })
  },
  front: (id) => {
    const { floats } = get()
    const me = floats.find((f) => f.id === id)
    if (me && floats[floats.length - 1] !== me) set({ floats: [...floats.filter((f) => f !== me), me] })
  },
  dock: (id) => {
    const { spots, floats } = get()
    const me = floats.find((f) => f.id === id)
    if (!me) return
    // Nothing else changed in the meantime: exactly where it was. Otherwise wherever there is room.
    const next = backTo(spots, id, me.before) ?? add(spots, id)
    if (next !== spots) set({ spots: next, floats: floats.filter((f) => f !== me) })
  },
  toggleFull: (id) => set({ full: get().full === id ? null : id }),
  setLocked: (v) => set({ locked: v }),
  reset: () => set({ spots: START[get().kind](), floats: [], full: null }),
}))

useDeck.subscribe(({ kind, spots, floats, other, locked }) => {
  const here = { spots, floats }
  const [song, kits] = kind === 'song' ? [here, other] : [other, here]
  remember(KEY, { ...song, locked, drums: kits })
})
