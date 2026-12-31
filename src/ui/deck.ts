import { create } from 'zustand'

/**
 * The deck: rows of windows that always fill the screen exactly. What one window gains, its neighbor
 * gives up. A closed window leaves a dashed outline in its place, and any window can be taken out to
 * float freely above the others.
 */

export type Group = 'Play' | 'Arrange' | 'Sound'
export type WinDef = { id: string; title: string; group: Group; icon: string; bg: 'surface' | 'paper' | 'pads' }

/** 16 × 16 line icons (1.6 wide, round ends). */
export const WINDOWS: WinDef[] = [
  { id: 'pads', title: 'Pads', group: 'Play', bg: 'pads', icon: 'M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z' },
  { id: 'padset', title: 'Pad settings', group: 'Play', bg: 'surface', icon: 'M14 8A6 6 0 1 1 2 8A6 6 0 1 1 14 8ZM8 8l2.8-2.8' },
  { id: 'beat', title: 'Beat editor', group: 'Play', bg: 'surface', icon: 'M2 4h2M6 4h2M10 4h2M2 8h2M10 8h2M6 12h2M12 12h2' },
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

/**
 * A spot: a window, or the outline a closed window left (slot). w: its share of the row's 12 parts
 * (any fraction). h: the row's height, as a weight: rows are scaled together to fill the screen.
 */
export type Spot = { id: string; w: number; h: number; slot?: boolean }
export type Rect = { x: number; y: number; w: number; h: number }
/** A floating window. before: the layout it was taken out of, so it can go back to its place. */
export type Float = Rect & { id: string; before?: Spot[] }
export type Side = 'l' | 'r' | 't' | 'b'

export const GAP = 10
export const COLS = 12
const MIN_W = 2
export const MIN_ROW = 120

export const defaultSpots = (): Spot[] => [
  { id: 'pads', w: 4, h: 100 },
  { id: 'padset', w: 5, h: 100 },
  { id: 'library', w: 3, h: 100 },
  { id: 'playlist', w: 12, h: 100 },
]

/** Spots are stored as one list; a row ends when its 12 parts are full. */
export function rowsOf(spots: Spot[]): Spot[][] {
  const rows: Spot[][] = []
  let used = COLS
  for (const s of spots) {
    if (used + s.w > COLS + 1e-3) {
      rows.push([])
      used = 0
    }
    rows[rows.length - 1].push(s)
    used += s.w
  }
  return rows
}

/** Back to one list: every row gets one height and exactly 12 parts (its windows share what's free). */
export function pack(rows: Spot[][]): Spot[] {
  return rows
    .filter((r) => r.length)
    .flatMap((r) => {
      const sum = r.reduce((a, s) => a + s.w, 0)
      const h = Math.max(...r.map((s) => s.h))
      return r.map((s) => ({ ...s, w: (s.w * COLS) / sum, h }))
    })
}

/** Each row's height in px, so that together they fill `room` exactly. None gets too small to use. */
export function rowHeights(spots: Spot[], room: number): number[] {
  const hs = rowsOf(spots).map((r) => Math.max(1, ...r.map((s) => s.h)))
  const space = Math.max(1, room - GAP * (hs.length - 1))
  const min = Math.min(MIN_ROW, space / hs.length)
  const fixed = new Set<number>()
  for (;;) {
    const free = hs.reduce((a, h, i) => (fixed.has(i) ? a : a + h), 0)
    const k = (space - fixed.size * min) / free
    const low = hs.findIndex((h, i) => !fixed.has(i) && h * k < min - 1e-6)
    if (low < 0) return hs.map((h, i) => (fixed.has(i) ? min : h * k))
    fixed.add(low)
  }
}

/** Move the line under row i by d px: only the two rows it separates change. */
export function moveRowLine(spots: Spot[], heights: number[], i: number, d: number): Spot[] {
  if (i < 0 || i + 1 >= heights.length) return spots
  const hs = heights.slice()
  const both = hs[i] + hs[i + 1]
  const min = Math.min(MIN_ROW, both / 2)
  hs[i] = Math.max(min, Math.min(both - min, hs[i] + d))
  hs[i + 1] = both - hs[i]
  return rowsOf(spots).flatMap((r, k) => r.map((s) => ({ ...s, h: hs[k] })))
}

/** Move the line right of a window by d parts: only it and the window right of it change. */
export function moveColLine(spots: Spot[], id: string, d: number): Spot[] {
  const row = rowsOf(spots).find((r) => r.some((s) => s.id === id))
  const i = row?.findIndex((s) => s.id === id) ?? -1
  if (!row || i + 1 >= row.length) return spots
  const [a, b] = [row[i], row[i + 1]]
  const both = a.w + b.w
  const min = Math.min(MIN_W, both / 2)
  const w = Math.max(min, Math.min(both - min, a.w + d))
  return spots.map((s) => (s.id === a.id ? { ...s, w } : s.id === b.id ? { ...s, w: both - w } : s))
}

const without = (spots: Spot[], id: string) => pack(rowsOf(spots).map((r) => r.filter((s) => s.id !== id)))

const meanHeight = (rows: Spot[][]) => (rows.length ? rows.reduce((a, r) => a + r[0].h, 0) / rows.length : 100)

/** Put a window next to another one (sharing its width), or in a row of its own above or below that row. */
export function insertAt(spots: Spot[], me: Spot, target: string, side: Side): Spot[] {
  if (me.id === target) return spots
  const rows = rowsOf(without(spots, me.id)).map((r) => r.map((s) => ({ ...s })))
  const ri = rows.findIndex((r) => r.some((s) => s.id === target))
  if (ri < 0) return spots
  const row = rows[ri]
  const i = row.findIndex((s) => s.id === target)
  if (side === 'l' || side === 'r') {
    row[i].w /= 2
    row.splice(side === 'r' ? i + 1 : i, 0, { ...me, w: row[i].w, h: row[i].h })
  } else {
    rows.splice(side === 'b' ? ri + 1 : ri, 0, [{ ...me, w: COLS, h: meanHeight(rows) }])
  }
  return pack(rows)
}

const addRow = (spots: Spot[], id: string): Spot[] => {
  return [...spots, { id, w: COLS, h: meanHeight(rowsOf(spots)) }]
}

const KEY = 'dreamchop.deck3'
const OLD_KEY = 'dreamchop.deck2'
type Saved = { spots: Spot[]; floats: Float[]; locked: boolean }

/** A layout saved before rows filled the screen: the same rows, with at least half the height for the pads. */
export function fromOld(spots: Spot[]): Spot[] {
  const next = pack(rowsOf(spots))
  const rows = rowsOf(next)
  const mine = rows.find((r) => r.some((s) => s.id === 'pads'))
  if (!mine) return next
  const others = rows.reduce((a, r) => (r === mine ? a : a + r[0].h), 0)
  return next.map((s) => (mine.some((m) => m.id === s.id) ? { ...s, h: Math.max(s.h, others) } : s))
}

function load(): Saved {
  const read = (key: string) => {
    try {
      const s = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Saved> | null
      return s && Array.isArray(s.spots) ? { ...s, spots: s.spots } : null
    } catch {
      return null
    }
  }
  const known = (x: { id: string; slot?: boolean }) => x.slot || !!winDef(x.id)
  const now = read(KEY)
  if (now && (now.spots.length || now.floats?.length)) return { spots: pack(rowsOf(now.spots.filter(known))), floats: (now.floats ?? []).filter(known), locked: !!now.locked }
  const old = read(OLD_KEY)
  if (old?.spots.length) return { spots: fromOld(old.spots.filter(known)), floats: [], locked: !!old.locked }
  return { spots: defaultSpots(), floats: [], locked: false }
}

let n = 0
const slotId = () => `slot-${Date.now().toString(36)}-${n++}`
const slotOf = (s: Spot): Spot => ({ id: slotId(), w: s.w, h: s.h, slot: true })

type Deck = Saved & {
  /** The window filling the screen, if any. */
  full: string | null
  close: (id: string) => void
  /** Put a window into a spot (an outline); if it was open elsewhere, that spot becomes an outline. */
  openAt: (id: string, spot: string) => void
  /** Open a window: into the first outline, or a new row at the bottom. One that floats comes to the front. */
  open: (id: string) => void
  removeSpot: (spot: string) => void
  /** Two windows trade places; the places keep their size. */
  swap: (a: string, b: string) => void
  move: (id: string, target: string, side: Side) => void
  setSpots: (spots: Spot[]) => void
  /** Take a window out of the rows, to float at this place. */
  float: (id: string, at: Rect) => void
  setFloat: (id: string, at: Rect) => void
  front: (id: string) => void
  /** Put a floating window back into the rows. */
  dock: (id: string) => void
  toggleFull: (id: string) => void
  setLocked: (v: boolean) => void
  reset: () => void
}

export const isOpen = (d: Pick<Deck, 'spots' | 'floats'>, id: string) => d.spots.some((s) => s.id === id) || d.floats.some((f) => f.id === id)

export const useDeck = create<Deck>((set, get) => ({
  ...load(),
  full: null,
  close: (id) =>
    set({
      spots: get().spots.map((s) => (s.id === id ? slotOf(s) : s)),
      floats: get().floats.filter((f) => f.id !== id),
      full: get().full === id ? null : get().full,
    }),
  openAt: (id, spot) =>
    set({
      spots: get().spots.map((s) => (s.id === spot ? { id, w: s.w, h: s.h } : s.id === id ? slotOf(s) : s)),
      floats: get().floats.filter((f) => f.id !== id),
    }),
  open: (id) => {
    const { spots, floats } = get()
    if (floats.some((f) => f.id === id)) return get().front(id)
    if (spots.some((s) => s.id === id)) return
    const slot = spots.find((s) => s.slot)
    if (slot) return get().openAt(id, slot.id)
    set({ spots: addRow(spots, id) })
  },
  removeSpot: (spot) => set({ spots: without(get().spots, spot) }),
  swap: (a, b) => {
    const spots = get().spots
    const sa = spots.find((s) => s.id === a)
    const sb = spots.find((s) => s.id === b)
    if (!sa || !sb) return
    set({ spots: spots.map((s) => (s === sa ? { ...sb, w: s.w, h: s.h } : s === sb ? { ...sa, w: s.w, h: s.h } : s)) })
  },
  move: (id, target, side) => {
    const me = get().spots.find((s) => s.id === id)
    if (me) set({ spots: insertAt(get().spots, me, target, side) })
  },
  setSpots: (spots) => set({ spots }),
  float: (id, at) => {
    const { spots, floats } = get()
    if (!spots.some((s) => s.id === id)) return
    set({ spots: without(spots, id), floats: [...floats, { id, ...at, before: spots }] })
  },
  setFloat: (id, at) => set({ floats: get().floats.map((f) => (f.id === id ? { ...f, ...at } : f)) }),
  front: (id) => {
    const { floats } = get()
    const me = floats.find((f) => f.id === id)
    if (me && floats[floats.length - 1] !== me) set({ floats: [...floats.filter((f) => f !== me), me] })
  },
  dock: (id) => {
    const { spots, floats } = get()
    const me = floats.find((f) => f.id === id)
    if (!me) return
    // Nothing else moved in the meantime: exactly where it was. Otherwise a row of its own.
    const ids = (l: Spot[]) => l.filter((s) => s.id !== id).map((s) => s.id).join()
    set({ spots: me.before && ids(me.before) === ids(spots) ? me.before : addRow(spots, id), floats: floats.filter((f) => f !== me) })
  },
  toggleFull: (id) => set({ full: get().full === id ? null : id }),
  setLocked: (v) => set({ locked: v }),
  reset: () => set({ spots: defaultSpots(), floats: [], full: null }),
}))

useDeck.subscribe(({ spots, floats, locked }) => localStorage.setItem(KEY, JSON.stringify({ spots, floats, locked })))
