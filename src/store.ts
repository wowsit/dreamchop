import { useMemo } from 'react'
import { create } from 'zustand'

export const STEPS = 16
export const PAD_COUNT = 16
export const DRUM_ROWS = ['kick', 'snare', 'hat'] as const

/** Keyboard keys for the 4x4 pads, laid out like the grid. */
export const PAD_KEYS = ['1', '2', '3', '4', 'q', 'w', 'e', 'r', 'a', 's', 'd', 'f', 'z', 'x', 'c', 'v']

/** Numpad mode: 9 pads, keys 1-9 laid out like a numpad (7 8 9 on top). */
export const NUMPAD_ORDER = [6, 7, 8, 3, 4, 5, 0, 1, 2]

export type Layout = 'grid' | 'numpad'
/** Preferences that stay the same across songs. */
/** pick = press a pad, choose its part of the song. cuts = cut one section into pieces. */
export type ChopStyle = 'pick' | 'cuts'
export type Options = { layout: Layout; snap: boolean; chopStyle: ChopStyle }
const DEFAULT_OPTIONS: Options = { layout: 'numpad', snap: true, chopStyle: 'pick' }
const OPTIONS_KEY = 'dreamchop-options'
const loadOptions = (): Options => {
  try {
    return { ...DEFAULT_OPTIONS, ...JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '{}') }
  } catch {
    return DEFAULT_OPTIONS
  }
}
export const padCount = (layout: Layout) => (layout === 'numpad' ? 9 : PAD_COUNT)
/** Which pad a key plays, or -1. */
export function padForKey(layout: Layout, key: string): number {
  if (layout === 'numpad') return /^[1-9]$/.test(key) ? Number(key) - 1 : -1
  return PAD_KEYS.indexOf(key.toLowerCase())
}
export const padKeyLabel = (layout: Layout, i: number) => (layout === 'numpad' ? String(i + 1) : PAD_KEYS[i].toUpperCase())

export const PAD_COLORS = [
  '#f4b6c2', '#f6c9a9', '#f3dd9b', '#cfe6a8',
  '#a9dccb', '#a9cfe9', '#b9bdf0', '#d3b9ec',
  '#efb7dd', '#f2b2b2', '#f4d2a8', '#e3ecaa',
  '#b3e3c2', '#a8dbe4', '#c2b8f0', '#e9b7cf',
]

export type PadSettings = { pitch: number; reverse: boolean; volume: number }
/** Effects, each 0..1. All 0 = untouched sound. */
export type Effects = { room: number; tape: number; muffle: number }
export type Source = { name: string; blob: Blob; buffer: AudioBuffer }
export type ChopMode = 'auto' | 'even' | 'tap'
export type Chop = { start: number; end: number }
/** Extra tools you add when you want them. Nothing is on at the start. */
export type Modules = { sequencer: boolean; effects: boolean; drums: boolean }

const emptyRow = () => Array<boolean>(STEPS).fill(false)
export const emptyPattern = (): Record<string, boolean[]> =>
  Object.fromEntries(
    [...Array.from({ length: PAD_COUNT }, (_, i) => `pad${i}`), ...DRUM_ROWS].map((k) => [k, emptyRow()]),
  )
const defaultPads = (): PadSettings[] =>
  Array.from({ length: PAD_COUNT }, () => ({ pitch: 0, reverse: false, volume: 0 }))
const emptyPicks = (): (Chop | null)[] => Array(PAD_COUNT).fill(null)
export const NO_EFFECTS: Effects = { room: 0, tape: 0, muffle: 0 }

type State = {
  source: Source | null
  detectedBpm: number | null
  zone: { start: number; end: number }
  cuts: number[]
  /** Pick mode: the part of the song each pad plays (null = empty pad). */
  picks: (Chop | null)[]
  /** Pad whose part is being picked in the big song view. */
  picking: number | null
  chopMode: ChopMode
  autoAmount: number
  evenParts: number
  pads: PadSettings[]
  selectedPad: number | null
  modules: Modules
  pattern: Record<string, boolean[]>
  bpm: number
  swing: number
  effects: Effects
  playing: boolean
  playStep: number
  busy: string | null
  error: string | null
  options: Options

  set: (p: Partial<State>) => void
  setSource: (s: Source, bpm: number | null, zone?: { start: number; end: number }) => void
  setCuts: (c: number[]) => void
  setPick: (i: number, c: Chop | null) => void
  setPad: (i: number, p: Partial<PadSettings>) => void
  toggleCell: (row: string, step: number) => void
  setModule: (k: keyof Modules, on: boolean) => void
  setOption: (p: Partial<Options>) => void
  fail: (msg: string) => void
}

export const useStore = create<State>((set, get) => ({
  source: null,
  detectedBpm: null,
  zone: { start: 0, end: 0 },
  cuts: [],
  picks: emptyPicks(),
  picking: null,
  chopMode: 'auto',
  autoAmount: 0.5,
  evenParts: 8,
  pads: defaultPads(),
  selectedPad: null,
  modules: { sequencer: false, effects: false, drums: false },
  pattern: emptyPattern(),
  bpm: 90,
  swing: 0,
  effects: NO_EFFECTS,
  playing: false,
  playStep: -1,
  busy: null,
  error: null,

  set: (p) => set(p),
  setSource: (source, bpm, picked) => {
    const d = source.buffer.duration
    // Songs are long: start with a short section so the chops land somewhere useful.
    const zone = picked ?? { start: 0, end: d > 20 ? Math.min(d, 10) : d }
    set({
      source,
      detectedBpm: bpm,
      bpm: bpm ? Math.round(bpm) : get().bpm,
      zone,
      cuts: [],
      picks: emptyPicks(),
      picking: null,
      pads: defaultPads(),
      selectedPad: null,
      pattern: emptyPattern(),
      error: null,
    })
  },
  setCuts: (cuts) => set({ cuts: [...cuts].sort((a, b) => a - b) }),
  setPick: (i, c) => set({ picks: get().picks.map((x, j) => (j === i ? c : x)) }),
  setPad: (i, p) => set({ pads: get().pads.map((x, j) => (j === i ? { ...x, ...p } : x)) }),
  toggleCell: (row, step) => {
    const pattern = { ...get().pattern }
    pattern[row] = pattern[row].map((v, i) => (i === step ? !v : v))
    set({ pattern })
  },
  setModule: (k, on) => {
    const modules = { ...get().modules, [k]: on }
    const patch: Partial<State> = { modules }
    // Removing a tool also removes what it did, so nothing plays that you can't see.
    if (k === 'effects' && !on) patch.effects = NO_EFFECTS
    if (k === 'drums' && !on) {
      const pattern = { ...get().pattern }
      DRUM_ROWS.forEach((r) => (pattern[r] = emptyRow()))
      patch.pattern = pattern
    }
    if (k === 'drums' && on) modules.sequencer = true
    if (k === 'sequencer' && !on) {
      modules.drums = false
      patch.pattern = emptyPattern()
    }
    set(patch)
  },
  fail: (error) => set({ error }),
  options: loadOptions(),
  setOption: (p) => {
    const options = { ...get().options, ...p }
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(options))
    const sel = get().selectedPad
    set({ options, selectedPad: sel !== null && sel >= padCount(options.layout) ? null : sel })
  },
}))

/** Chops are the pieces between cut points (inside the selected section). One per pad. */
export function getChops(cuts: number[], zone: { start: number; end: number }, max: number): Chop[] {
  const inside = cuts.filter((c) => c >= zone.start && c < zone.end)
  return inside
    .map((start, i) => ({ start, end: inside[i + 1] ?? zone.end }))
    .filter((c) => c.end - c.start > 0.02)
    .slice(0, max)
}

type ChopInputs = Pick<State, 'cuts' | 'zone' | 'picks' | 'options'>
/** What each pad plays, by pad number (null = empty), for whichever chop style is on. */
export function padChops({ cuts, zone, picks, options }: ChopInputs): (Chop | null)[] {
  const n = padCount(options.layout)
  if (options.chopStyle === 'pick') return picks.slice(0, n)
  const dense = getChops(cuts, zone, n)
  return Array.from({ length: n }, (_, i) => dense[i] ?? null)
}
export function usePadChops() {
  const cuts = useStore((s) => s.cuts)
  const zone = useStore((s) => s.zone)
  const picks = useStore((s) => s.picks)
  const options = useStore((s) => s.options)
  return useMemo(() => padChops({ cuts, zone, picks, options }), [cuts, zone, picks, options])
}

export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`
