import { create } from 'zustand'

/**
 * The deck: windows tiled in a 12-column grid that fills the screen. Each spot keeps its size;
 * a closed window leaves a dashed outline of the same size in its place.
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

/** A spot: a window, or the outline a closed window left (slot). w in columns (1..12), h in px. */
export type Spot = { id: string; w: number; h: number; slot?: boolean }

export const GAP = 10
export const COLS = 12
export const MIN_H = 140

/** Room below the top deck. */
const avail = () => Math.max(520, window.innerHeight - 168)

export function defaultSpots(): Spot[] {
  const h = avail()
  const top = Math.round(h * 0.44) - GAP
  return [
    { id: 'pads', w: 4, h: top },
    { id: 'padset', w: 5, h: top },
    { id: 'library', w: 3, h: top },
    { id: 'playlist', w: 12, h: h - top - 2 * GAP },
  ]
}

const KEY = 'dreamchop.deck2'
type Saved = { spots: Spot[]; locked: boolean }
function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null
    if (s?.spots?.length) return { spots: fillRows(s.spots.filter((x) => x.slot || winDef(x.id))), locked: !!s.locked }
  } catch {
    /* default */
  }
  return { spots: defaultSpots(), locked: false }
}

/** Each row's last window takes any columns left over, so no row ends in a gap. */
export function fillRows(spots: Spot[]): Spot[] {
  const out = spots.map((s) => ({ ...s }))
  let used = 0
  out.forEach((s, k) => {
    if (used + s.w > COLS) used = 0
    used += s.w
    const next = out[k + 1]
    if (!next || used + next.w > COLS) {
      s.w += COLS - used
      used = COLS
    }
  })
  return out
}

let n = 0
const slotId = () => `slot-${Date.now().toString(36)}-${n++}`

type Deck = Saved & {
  /** The window filling the screen, if any. */
  full: string | null
  close: (id: string) => void
  /** Put a window into a spot (an outline); if it was open elsewhere, that spot becomes an outline. */
  openAt: (id: string, spot: string) => void
  /** Open a window: into the first outline, or a new full-width spot at the bottom. */
  open: (id: string) => void
  removeSpot: (spot: string, grow?: string) => void
  swap: (a: string, b: string) => void
  /** Take a window out and put it right before or after another one. */
  move: (id: string, target: string, after: boolean) => void
  resize: (id: string, w: number, h: number) => void
  toggleFull: (id: string) => void
  setLocked: (v: boolean) => void
  reset: () => void
}

export const useDeck = create<Deck>((set, get) => ({
  ...load(),
  full: null,
  close: (id) =>
    set({
      spots: get().spots.map((s) => (s.id === id ? { id: slotId(), w: s.w, h: s.h, slot: true } : s)),
      full: get().full === id ? null : get().full,
    }),
  openAt: (id, spot) =>
    set({
      spots: get().spots.map((s) => (s.id === spot ? { id, w: s.w, h: s.h } : s.id === id ? { id: slotId(), w: s.w, h: s.h, slot: true } : s)),
    }),
  open: (id) => {
    const { spots } = get()
    if (spots.some((s) => s.id === id)) return
    const slot = spots.find((s) => s.slot)
    if (slot) return get().openAt(id, slot.id)
    set({ spots: [...spots, { id, w: COLS, h: Math.round(avail() * 0.5) }] })
  },
  removeSpot: (spot, grow) => {
    const spots = get().spots
    const gone = spots.find((s) => s.id === spot)
    set({ spots: spots.filter((s) => s.id !== spot).map((s) => (s.id === grow && gone ? { ...s, w: Math.min(COLS, s.w + gone.w) } : s)) })
  },
  // Spots keep their size: two windows trade places.
  swap: (a, b) => {
    const spots = get().spots
    const ia = spots.findIndex((s) => s.id === a)
    const ib = spots.findIndex((s) => s.id === b)
    if (ia < 0 || ib < 0) return
    const next = spots.slice()
    next[ia] = { ...spots[ib], w: spots[ia].w, h: spots[ia].h }
    next[ib] = { ...spots[ia], w: spots[ib].w, h: spots[ib].h }
    set({ spots: next })
  },
  move: (id, target, after) => {
    const spots = get().spots
    const me = spots.find((s) => s.id === id)
    if (!me || id === target) return
    const rest = spots.filter((s) => s.id !== id)
    const i = rest.findIndex((s) => s.id === target)
    if (i < 0) return
    rest.splice(after ? i + 1 : i, 0, { ...me })
    set({ spots: fillRows(rest) })
  },
  // A row always stays full: the width one window gives up or takes comes from its neighbor in the row.
  resize: (id, w, h) => {
    const spots = get().spots.map((s) => ({ ...s }))
    const i = spots.findIndex((s) => s.id === id)
    if (i < 0) return
    const rows: number[][] = []
    let used = COLS
    spots.forEach((s, k) => {
      if (used + s.w > COLS) rows.push([]), (used = 0)
      rows[rows.length - 1].push(k)
      used += s.w
    })
    const row = rows.find((r) => r.includes(i))!
    const me = spots[i]
    const at = row.indexOf(i)
    const nb = row.length > 1 ? spots[row[at + 1] ?? row[at - 1]] : null
    let want = Math.max(2, Math.min(COLS, w))
    if (nb) {
      want = Math.min(want, me.w + nb.w - 2)
      nb.w += me.w - want
    }
    me.w = want
    me.h = Math.max(MIN_H, h)
    set({ spots })
  },
  toggleFull: (id) => set({ full: get().full === id ? null : id }),
  setLocked: (v) => set({ locked: v }),
  reset: () => set({ spots: defaultSpots(), full: null }),
}))

useDeck.subscribe((s) => localStorage.setItem(KEY, JSON.stringify({ spots: s.spots, locked: s.locked })))
