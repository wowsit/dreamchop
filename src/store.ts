import { useMemo } from 'react'
import { create } from 'zustand'
import { freeze, produce, type Draft } from 'immer'
import type { Arrangement, Cut, Id, MasterFx, Media, Project, Song, SoundSettings, Track } from './project/types'
import { NO_FX, combine, keepClips, resolveClip, resolvePad, uid } from './project/sound'
import { recall, remember } from './project/remember'

export * from './project/types'
export type { Draft } from 'immer'

export const PAD_COUNT = 16

/** Keyboard keys for the 4x4 pads, laid out like the grid. */
export const PAD_KEYS = ['1', '2', '3', '4', 'q', 'w', 'e', 'r', 'a', 's', 'd', 'f', 'z', 'x', 'c', 'v']
/** Numpad mode: 9 pads, keys 1-9 laid out like a numpad (7 8 9 on top). */
export const NUMPAD_ORDER = [6, 7, 8, 3, 4, 5, 0, 1, 2]

export const PAD_COLORS = [
  '#C6B5F3', '#F3AFD2', '#F9CDB0', '#B3CBF6',
  '#F6E3A1', '#E0B8F0', '#F7A99B', '#B9BEF5',
  '#E8D5BC', '#BFE0F7', '#F5B5B5', '#D8E4A0',
  '#D9BCD0', '#F7C08F', '#BFC9DC', '#CFA5D8',
]
/** The title strip of each pad color: same hue, a bit darker (clip names sit on it). */
export const PAD_STRIPS = [
  '#AC97E8', '#E88FBE', '#F0B08A', '#8FB2EF',
  '#E6CB6E', '#CC97E3', '#EA8877', '#979EEC',
  '#D2B994', '#93C6EC', '#E99595', '#BFD071',
  '#C29BB6', '#EBA468', '#9FADC7', '#C494CE',
]
/** What canvas drawing uses (it can't read CSS variables). */
export const DREAM_CANVAS = {
  ink: '#3A2A5E', wave: '#3A2A5E', waveQuiet: '#A58FCB', background: '#EBDDF5', lane: '#FFF7FB',
  bar: '#B9A2DB', beat: '#E2D2F1', fine: '#F0E5F8', select: '#6B4FB0', live: '#6FE3C8',
} as const
export const SONG_COLORS = ['#AC97E8', '#E88FBE', '#F0B08A', '#8FB2EF', '#E6CB6E', '#CC97E3', '#EA8877', '#979EEC']

// ---------- options (preferences, kept across projects) ----------

export type Layout = 'grid' | 'numpad'
/** pick = press a pad, choose its part of the song. cuts = cut one section into pieces. */
export type ChopStyle = 'pick' | 'cuts'
export type Options = {
  layout: Layout
  snap: boolean
  chopStyle: ChopStyle
  /** Show the advanced tools (mixer, automation, extra effects, extra playlist tools). */
  advanced: boolean
  /** Values as round knobs (default) or as sliders. */
  controls?: 'knobs' | 'sliders'
  /** Overdrive mode: every slider goes far past its normal range. */
  overdrive: boolean
  /** Playlist grid in beats; 0 = whole bars, -1 = no snapping. */
  grid: number
  /** Scroll the playlist along with the playhead while playing. */
  follow: boolean
  /** MP3 export quality in kbps. */
  mp3Kbps: number
  /** How much splitting into stems cleans up (missing = light). */
  stemClean?: 'off' | 'light' | 'strong'
  /** Recording: count-in length in bars (0 = none). */
  recCountIn: number
  /** Recording: metronome click while recording. */
  recClick: boolean
  /** Recording: 0 = snap exactly to the grid, 1 = keep your own timing. */
  recFeel: number
  /** Recording: how long you hold a pad sets the hit's length. */
  recHold: boolean
  /** Recording: what plays along: 'none', 'playlist' or a song id. */
  recAlong: string
  /** Recording: bars of a new pattern's loop (0 = free: as long as you play). */
  recBars: number
  /** Recording: grid hits snap to, in beats (0 = off). */
  recGrid: number
  /** Take editor: play along with the playlist/song (off = the take alone). */
  teAlong: boolean
  /** Take editor: show the settings (sticky). */
  teAdvanced: boolean
}
const OPTIONS_KEY = 'dreamchop-options'
export const DEFAULT_MASTER: MasterFx = { volume: 0 }

export const DEFAULT_OPTIONS: Options = { layout: 'numpad', snap: true, chopStyle: 'pick', advanced: false, overdrive: false, grid: 1, follow: true, mp3Kbps: 320, recCountIn: 1, recClick: true, recFeel: 0, recHold: false, recAlong: 'playlist', recBars: 0, recGrid: 0.25, teAlong: false, teAdvanced: false }
const loadOptions = (): Options => {
  try {
    const saved = recall<Partial<Options> & { alongFixed?: boolean; holdFixed?: boolean }>(OPTIONS_KEY, {})
    // "Hold for length" was on by default by mistake: a tap should record the whole sound.
    if (!saved.alongFixed) {
      saved.recAlong = 'playlist'
      saved.alongFixed = true
    }
    if (!saved.holdFixed) {
      saved.recHold = false
      saved.holdFixed = true
    }
    return { ...DEFAULT_OPTIONS, ...saved }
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

// ---------- project helpers ----------

export const emptyPads = (): (Cut | null)[] => Array(PAD_COUNT).fill(null)

export function newTrack(n: number): Track {
  return {
    id: uid(),
    name: `Track ${n}`,
    color: SONG_COLORS[(n - 1) % SONG_COLORS.length],
    volume: 0,
    pan: 0,
    mute: false,
    solo: false,
    fx: structuredClone(NO_FX),
    automation: [],
  }
}

export function newArrangement(name: string): Arrangement {
  return {
    id: uid(),
    name,
    tracks: [newTrack(1), newTrack(2), newTrack(3)],
    clips: [],
    clipSounds: {},
    markers: [],
    timeSigs: [{ bar: 0, num: 4, den: 4 }],
    loop: { start: 0, end: 16, on: false },
  }
}

export function newProject(): Project {
  const arr = newArrangement('Arrangement 1')
  return { version: 3, bpm: 90, songs: [], arrangements: [arr], arrangementId: arr.id, master: { ...DEFAULT_MASTER }, kit: { pads: Array(PAD_COUNT).fill(null) }, patterns: [] }
}

/** Chops are the pieces between cut points (inside the selected section). One per pad. */
export function getChops(cuts: number[], zone: { start: number; end: number }, max: number): { start: number; end: number }[] {
  const inside = cuts.filter((c) => c >= zone.start && c < zone.end)
  return inside
    .map((start, i) => ({ start, end: inside[i + 1] ?? zone.end }))
    .filter((c) => c.end - c.start > 0.02)
    .slice(0, max)
}

/** "Cut a section": turn the section's cut points into pads, keeping each pad's sound. */
function writeSectionPads(song: Draft<Song>) {
  const chops = getChops(song.sectionCuts, song.section, PAD_COUNT)
  song.pads = Array.from({ length: PAD_COUNT }, (_, i) => {
    const c = chops[i]
    if (!c) return null
    return { start: c.start, end: c.end, sound: song.pads[i]?.sound ?? {}, name: song.pads[i]?.name }
  })
}

// ---------- the store ----------

export type ChopMode = 'even' | 'tap'
export type Editing = { level: 'song' } | { level: 'cut'; pad: number } | { level: 'clip'; clipId: Id } | null

export type State = {
  project: Project
  media: Record<Id, Media>

  // UI (not saved in the project, not undoable)
  songId: Id | null
  selectedPad: number | null
  picking: number | null
  /** The "add a song" screen is open. */
  adding: boolean
  selectedClips: Id[]
  /** What the sound editor shows. */
  editing: Editing
  playing: boolean
  /** Recording pad presses into the open pattern. */
  recording: boolean
  /** The Kit page is open (instead of a song's pads). */
  kitOpen: boolean
  /** Kit pad being filled (shows the chooser). */
  kitPick: number | null
  /** The pattern shown under the pads (and recorded into). */
  patternId: Id | null
  /** The take editor is open (for the pattern above). */
  takeEditor: boolean
  /** The piano take open in the piano window (null = closed). */
  piano: Id | null
  /** The bass shown in the Bass window. */
  bass: Id | null
  /** The clip open in the chop window. */
  chopClip: Id | null
  /** Beats left in the count-in (0 = none). */
  countIn: number
  /** Playlist position in beats. */
  playhead: number
  busy: string | null
  error: string | null
  options: Options
  chopMode: ChopMode
  evenParts: number

  past: Project[]
  future: Project[]
  lastKey: string | null

  set: (p: Partial<State>) => void
  /** Change the project. Changes with the same `key` in a row become one undo step (e.g. a drag). */
  update: (recipe: (p: Draft<Project>) => void, key?: string) => void
  /** End a run of merged changes, so the next change is its own undo step. */
  endGesture: () => void
  undo: () => void
  redo: () => void
  setOption: (p: Partial<Options>) => void
  fail: (msg: string) => void

  addSong: (media: Media, name: string, bpm: number | null, section: { start: number; end: number }, from?: Song['from']) => Id
  removeSong: (id: Id) => void
  setPad: (pad: number, cut: Cut | null) => void
  setSection: (zone: { start: number; end: number }) => void
  setSectionCuts: (cuts: number[]) => void
}

const HISTORY = 200

export const useStore = create<State>((set, get) => ({
  project: newProject(),
  media: {},
  songId: null,
  selectedPad: null,
  picking: null,
  adding: false,
  selectedClips: [],
  editing: null,
  playing: false,
  recording: false,
  kitOpen: false,
  kitPick: null,
  patternId: null,
  takeEditor: false,
  piano: null,
  bass: null,
  chopClip: null,
  countIn: 0,
  playhead: 0,
  busy: null,
  error: null,
  options: loadOptions(),
  chopMode: 'even',
  evenParts: 8,
  past: [],
  future: [],
  lastKey: null,

  set: (p) => set(p),
  update: (recipe, key) => {
    const { project, past, lastKey } = get()
    const next = keepClips(project, produce(project, recipe))
    if (next === project) return
    const merge = key !== undefined && key === lastKey
    set({
      project: next,
      // Frozen like every later step (the very first project isn't frozen by produce).
      past: merge ? past : [...past.slice(-HISTORY + 1), freeze(project, true)],
      future: [],
      lastKey: key ?? null,
    })
  },
  endGesture: () => set({ lastKey: null }),
  undo: () => {
    const { past, project, future } = get()
    const prev = past[past.length - 1]
    if (!prev) return
    set({ project: prev, past: past.slice(0, -1), future: [project, ...future], lastKey: null })
    fixSelection()
  },
  redo: () => {
    const { past, project, future } = get()
    const next = future[0]
    if (!next) return
    set({ project: next, past: [...past, project], future: future.slice(1), lastKey: null })
    fixSelection()
  },
  setOption: (p) => {
    const options = { ...get().options, ...p }
    remember(OPTIONS_KEY, options)
    const sel = get().selectedPad
    set({ options, selectedPad: sel !== null && sel >= padCount(options.layout) ? null : sel })
  },
  fail: (error) => set({ error }),

  addSong: (media, name, bpm, section, from) => {
    const id = uid()
    const first = get().project.songs.length === 0
    get().update((p) => {
      p.songs.push({
        id,
        name,
        duration: media.buffer.duration,
        bpm,
        key: null,
        color: SONG_COLORS[p.songs.length % SONG_COLORS.length],
        sound: {},
        pads: emptyPads(),
        section,
        sectionCuts: [],
        ...(from ? { from } : {}),
      })
      // The first song sets the project tempo, unless something is already arranged.
      const arr = p.arrangements.find((a) => a.id === p.arrangementId)
      if (first && bpm && !arr?.clips.length) p.bpm = Math.round(bpm)
    })
    set({ media: { ...get().media, [id]: media }, songId: id, selectedPad: null, picking: null, editing: null, adding: false })
    return id
  },
  removeSong: (id) => {
    get().update((p) => {
      for (const a of p.arrangements) a.clips = a.clips.filter((c) => c.patternId || (c.own ? c.own.songId !== id : c.songId !== id && resolveClip(p as Project, c)?.song.id !== id))
      p.songs = p.songs.filter((s) => s.id !== id)
    })
    const songs = openable(get().project.songs)
    const { songId, bass } = get()
    set({ songId: songs.some((s) => s.id === songId) ? songId : (songs[songs.length - 1]?.id ?? null), bass: bass === id ? null : bass, selectedPad: null, editing: null })
  },
  setPad: (pad, cut) => {
    const id = get().songId
    get().update((p) => {
      const song = p.songs.find((s) => s.id === id)
      if (song) song.pads[pad] = cut
    })
  },
  setSection: (zone) => {
    const id = get().songId
    get().update((p) => {
      const song = p.songs.find((s) => s.id === id)
      if (!song) return
      song.section = zone
      writeSectionPads(song)
    }, `section-${id}`)
  },
  setSectionCuts: (cuts) => {
    const id = get().songId
    get().update((p) => {
      const song = p.songs.find((s) => s.id === id)
      if (!song) return
      song.sectionCuts = [...cuts].sort((a, b) => a - b)
      writeSectionPads(song)
    })
  },
}))

/** Songs with pads to play. Basslines have their own window. */
export const openable = (songs: Song[]) => songs.filter((s) => !s.bass)

/** After undo/redo the selected things may be gone. */
function fixSelection() {
  const s = useStore.getState()
  const songIds = openable(s.project.songs).map((x) => x.id)
  const clipIds = new Set(currentArrangement(s).clips.map((c) => c.id))
  useStore.setState({
    songId: s.songId && songIds.includes(s.songId) ? s.songId : (songIds[songIds.length - 1] ?? null),
    selectedClips: s.selectedClips.filter((id) => clipIds.has(id)),
    bass: s.bass && s.project.songs.some((x) => x.id === s.bass) ? s.bass : null,
    editing: s.editing?.level === 'clip' && !clipIds.has(s.editing.clipId) ? null : s.editing,
  })
}

// ---------- selectors ----------

type S = ReturnType<typeof useStore.getState>
export const currentSong = (s: Pick<S, 'project' | 'songId'>): Song | null =>
  s.project.songs.find((x) => x.id === s.songId) ?? null
export const currentArrangement = (s: Pick<S, 'project'>): Arrangement =>
  s.project.arrangements.find((a) => a.id === s.project.arrangementId) ?? s.project.arrangements[0]
export const songById = (s: Pick<S, 'project'>, id: Id) => s.project.songs.find((x) => x.id === id) ?? null

export function useSong() {
  const project = useStore((s) => s.project)
  const songId = useStore((s) => s.songId)
  return useMemo(() => currentSong({ project, songId }), [project, songId])
}
export function useArrangement() {
  const project = useStore((s) => s.project)
  return useMemo(() => currentArrangement({ project }), [project])
}
/** The current song's audio. */
export function useMedia() {
  const songId = useStore((s) => s.songId)
  return useStore((s) => (songId ? s.media[songId] : undefined))
}

/** What each pad of the current song plays (null = empty), for the current pad layout. */
export function usePadChops(): (Cut | null)[] {
  const song = useSong()
  const layout = useStore((s) => s.options.layout)
  return useMemo(() => (song ? song.pads.slice(0, padCount(layout)) : []), [song, layout])
}

export function soundOfPad(s: Pick<S, 'project'>, songId: Id, pad: number): SoundSettings | null {
  const r = resolvePad(s.project, songId, pad)
  return r ? combine(...r.patches) : null
}

export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`
