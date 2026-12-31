import type { Hit } from './types'
import { uid } from './sound'

/**
 * Piano roll music helpers. Pitches are semitones from the pad's own note. The take's `tune` says
 * which real note that is (semitones from C4; missing = C4). Pure functions on hits, so they can be
 * tested without audio.
 */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
/** The real name of pitch n, when the pad's own note is `tune` semitones from C4 (e.g. -3: the pad note is A3). */
export const noteName = (n: number, tune = 0) => {
  const m = n + tune
  return `${NOTE_NAMES[((m % 12) + 12) % 12]}${4 + Math.floor(m / 12)}`
}
const pc = (n: number) => ((n % 12) + 12) % 12

const FLATS: Record<string, string> = { Db: 'C#', Eb: 'D#', Gb: 'F#', Ab: 'G#', Bb: 'A#' }
/** A key like "A minor" or "Bb major": its root (0 = C) and whether it is minor. null if it isn't one. */
export function parseKey(key: string | null | undefined): { root: number; minor: boolean } | null {
  const m = key?.trim().match(/^([A-G][#b]?)\s*(major|minor|maj|min|m)?$/i)
  if (!m) return null
  const name = m[1][0].toUpperCase() + (m[1][1] ?? '')
  const root = NOTE_NAMES.indexOf(FLATS[name] ?? name)
  if (root < 0) return null
  return { root, minor: /^m(in(or)?)?$/i.test(m[2] ?? '') }
}

/** The scale root, in pitches of the take (0..11), that puts the scale on the song's key. */
export function keyRoot(key: string | null | undefined, tune = 0): number | null {
  const k = parseKey(key)
  return k ? pc(k.root - tune) : null
}
export const isBlack = (n: number) => [1, 3, 6, 8, 10].includes(((n % 12) + 12) % 12)

export const SCALES: Record<string, { name: string; steps: number[] }> = {
  off: { name: 'All notes', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  major: { name: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: 'Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  harmonic: { name: 'Harmonic minor', steps: [0, 2, 3, 5, 7, 8, 11] },
  dorian: { name: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
  phrygian: { name: 'Phrygian', steps: [0, 1, 3, 5, 7, 8, 10] },
  lydian: { name: 'Lydian', steps: [0, 2, 4, 6, 7, 9, 11] },
  mixolydian: { name: 'Mixolydian', steps: [0, 2, 4, 5, 7, 9, 10] },
  pentaMajor: { name: 'Pentatonic major', steps: [0, 2, 4, 7, 9] },
  pentaMinor: { name: 'Pentatonic minor', steps: [0, 3, 5, 7, 10] },
  blues: { name: 'Blues', steps: [0, 3, 5, 6, 7, 10] },
}

export const inScale = (n: number, root: number, scale: string) => (SCALES[scale] ?? SCALES.off).steps.includes(pc(n - root))

/** The nearest note of the scale (ties go down). */
export function snapToScale(n: number, root: number, scale: string): number {
  for (let d = 0; d < 12; d++) {
    if (inScale(n - d, root, scale)) return n - d
    if (inScale(n + d, root, scale)) return n + d
  }
  return n
}

/** Chord shapes, in semitones above the clicked note. 'scale' builds the chord from the scale instead. */
export const CHORDS: Record<string, { name: string; notes: number[] }> = {
  single: { name: 'Single note', notes: [0] },
  scale: { name: 'Chord of the scale', notes: [] },
  scale7: { name: '7th chord of the scale', notes: [] },
  major: { name: 'Major', notes: [0, 4, 7] },
  minor: { name: 'Minor', notes: [0, 3, 7] },
  power: { name: 'Power', notes: [0, 7, 12] },
  sus2: { name: 'Sus2', notes: [0, 2, 7] },
  sus4: { name: 'Sus4', notes: [0, 5, 7] },
  dim: { name: 'Diminished', notes: [0, 3, 6] },
  aug: { name: 'Augmented', notes: [0, 4, 8] },
  maj7: { name: 'Major 7', notes: [0, 4, 7, 11] },
  min7: { name: 'Minor 7', notes: [0, 3, 7, 10] },
  dom7: { name: 'Dominant 7', notes: [0, 4, 7, 10] },
  add9: { name: 'Add 9', notes: [0, 4, 7, 14] },
  min9: { name: 'Minor 9', notes: [0, 3, 7, 10, 14] },
}

/** The 7-note scale chords are built from: pentatonic and blues borrow theirs, "all notes" uses major. */
export function chordScale(scale: string): string {
  if (scale === 'pentaMinor' || scale === 'blues') return 'minor'
  if (scale === 'pentaMajor' || scale === 'off' || !SCALES[scale]) return 'major'
  return scale
}

/** Stack every other note of the scale on top of n (n is first snapped into the scale). */
function scaleChord(n: number, root: number, scale: string, size: number): number[] {
  const sc = chordScale(scale)
  const use = SCALES[sc].steps
  const base = snapToScale(n, root, sc)
  const rel = base - root
  const oct = Math.floor(rel / 12)
  let idx = use.indexOf(((rel % 12) + 12) % 12)
  if (idx < 0) idx = 0
  const out: number[] = []
  for (let k = 0; k < size; k++) {
    const i = idx + k * 2
    out.push(root + oct * 12 + use[i % use.length] + 12 * Math.floor(i / use.length))
  }
  return out
}

/** The notes a click on n places. */
export function chordNotes(n: number, chord: string, root: number, scale: string): number[] {
  if (chord === 'scale') return scaleChord(n, root, scale, 3)
  if (chord === 'scale7') return scaleChord(n, root, scale, 4)
  return (CHORDS[chord] ?? CHORDS.single).notes.map((x) => n + x)
}

const snapTo = (b: number, grid: number) => Math.round(b / grid) * grid

/** Notes that start together are one chord (close enough counts, so played or strummed chords still do). */
export function chordsOf(hits: Hit[], within = 0.07): Hit[][] {
  const sorted = [...hits].sort((a, b) => a.beat - b.beat || (a.pitch ?? 0) - (b.pitch ?? 0))
  const out: Hit[][] = []
  for (const h of sorted) {
    const last = out[out.length - 1]
    if (last && h.beat - last[0].beat < within) last.push(h)
    else out.push([h])
  }
  return out
}

/** Strum: each next note of a chord starts a little later (like a guitar), lowest first. */
export function strum(hits: Hit[], amount: number): Hit[] {
  const out: Hit[] = []
  for (const chord of chordsOf(hits)) {
    const order = [...chord].sort((a, b) => (a.pitch ?? 0) - (b.pitch ?? 0))
    const start = Math.min(...chord.map((h) => h.beat))
    order.forEach((h, i) => {
      const shift = start + i * amount - h.beat
      out.push({ ...h, beat: h.beat + shift, length: h.length !== undefined ? Math.max(0.05, h.length - shift) : undefined })
    })
  }
  return out
}

/** Move starts (and ends) onto the grid. */
export function quantize(hits: Hit[], grid: number): Hit[] {
  return hits.map((h) => {
    const beat = snapTo(h.beat, grid)
    const end = h.length !== undefined ? Math.max(beat + grid, snapTo(h.beat + h.length, grid)) : undefined
    return { ...h, beat, length: end !== undefined ? end - beat : undefined }
  })
}

/** Legato: every note lasts until the next note starts (the last ones last to the end of the take). */
export function legato(hits: Hit[], patternLength: number): Hit[] {
  const starts = [...new Set(hits.map((h) => +h.beat.toFixed(4)))].sort((a, b) => a - b)
  return hits.map((h) => {
    const next = starts.find((s) => s > h.beat + 1e-3)
    return { ...h, length: Math.max(0.05, (next ?? Math.max(patternLength, h.beat + (h.length ?? 1))) - h.beat) }
  })
}

export const transpose = (hits: Hit[], by: number): Hit[] => hits.map((h) => ({ ...h, pitch: (h.pitch ?? 0) + by }))

/** Copies right after the selection (by its own length, rounded up to the grid). */
export function duplicate(hits: Hit[], grid: number): Hit[] {
  if (!hits.length) return []
  const from = Math.min(...hits.map((h) => h.beat))
  const to = Math.max(...hits.map((h) => h.beat + (h.length ?? grid)))
  const span = Math.max(grid, Math.ceil((to - from) / grid - 1e-6) * grid)
  return hits.map((h) => ({ ...h, id: uid(), beat: h.beat + span }))
}

export const clampPitch = (hits: Hit[], low: number, high: number): Hit[] => hits.map((h) => ({ ...h, pitch: Math.max(low, Math.min(high, h.pitch ?? 0)) }))

/** Fit to scale: move every note onto the nearest note of the scale. */
export const fitToScale = (hits: Hit[], root: number, scale: string): Hit[] => hits.map((h) => ({ ...h, pitch: snapToScale(h.pitch ?? 0, root, scale) }))

/** Inversion: the lowest note of each chord goes up an octave (or the highest down). */
export function invert(hits: Hit[], up: boolean): Hit[] {
  const out: Hit[] = []
  for (const chord of chordsOf(hits)) {
    if (chord.length < 2) {
      out.push(...chord)
      continue
    }
    const sorted = [...chord].sort((a, b) => (a.pitch ?? 0) - (b.pitch ?? 0))
    const move = up ? sorted[0] : sorted[sorted.length - 1]
    for (const h of chord) out.push(h === move ? { ...h, pitch: (h.pitch ?? 0) + (up ? 12 : -12) } : h)
  }
  return out
}

/** A small seeded random generator, so the same number always gives the same rolls. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------- chance ----------

/** A whole-number hash of some strings (FNV-1a), to seed a roll. */
export function hashSeed(...parts: (string | number)[]): number {
  let h = 0x811c9dc5
  for (const ch of parts.join('|')) {
    h ^= ch.charCodeAt(0)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * Does a note with a chance play? Missing or 1 = always, 0 = never. With `seed` the roll is
 * deterministic (the same seed always gives the same answer), without it it is random.
 */
export function rollChance(chance: number | undefined, seed?: number): boolean {
  if (chance === undefined || chance >= 1) return true
  if (chance <= 0) return false
  const r = seed === undefined ? Math.random() : seeded(seed)()
  return r < chance
}

/**
 * Playlist playback and export: the roll for a note in a pattern block depends only on the block,
 * which time round the pattern it is, and the note. So playback and export (and every replay)
 * agree, while each repetition of the block still rolls on its own.
 */
export const playsInBlock = (h: Pick<Hit, 'id' | 'chance' | 'mute'>, clipId: string, rep: number) => !h.mute && rollChance(h.chance, hashSeed(clipId, rep, h.id))

// ---------- small tools ----------

const EPS = 1e-6

/** Chop: split every note into grid-long pieces (the last piece keeps what is left). */
export function chop(hits: Hit[], grid: number): Hit[] {
  const out: Hit[] = []
  for (const h of hits) {
    const len = h.length ?? grid
    if (len <= grid + EPS) {
      out.push(h)
      continue
    }
    for (let at = 0, i = 0; at < len - EPS; at += grid, i++) {
      const piece = Math.min(grid, len - at)
      if (piece < EPS) break
      out.push({ ...h, id: i === 0 ? h.id : uid(), beat: h.beat + at, length: piece, fadeIn: i === 0 ? h.fadeIn : undefined, fadeOut: at + piece >= len - EPS ? h.fadeOut : undefined })
    }
  }
  return out
}

/** Glue: notes of the same pitch where one ends right where the next starts become one long note. */
export function glue(hits: Hit[], grid = 0.25): Hit[] {
  const byPitch = new Map<number, Hit[]>()
  for (const h of hits) byPitch.set(h.pitch ?? 0, [...(byPitch.get(h.pitch ?? 0) ?? []), h])
  const out: Hit[] = []
  for (const list of byPitch.values()) {
    list.sort((a, b) => a.beat - b.beat)
    const run: Hit[] = []
    for (const h of list) {
      const cur = run[run.length - 1]
      if (cur && Math.abs(h.beat - (cur.beat + (cur.length ?? grid))) < 1e-3) run[run.length - 1] = { ...cur, length: h.beat + (h.length ?? grid) - cur.beat, fadeOut: h.fadeOut }
      else run.push({ ...h })
    }
    out.push(...run)
  }
  return out.sort((a, b) => a.beat - b.beat || (a.pitch ?? 0) - (b.pitch ?? 0))
}

/** Copies of notes (new ids) moved so the earliest one starts at `at`. */
export function pasteAt(hits: Hit[], at: number, pad?: number): Hit[] {
  if (!hits.length) return []
  const from = Math.min(...hits.map((h) => h.beat))
  return hits.map((h) => ({ ...h, id: uid(), beat: h.beat - from + at, pad: pad ?? h.pad }))
}

/** Mute or unmute notes: if any of them plays, all go quiet; if all are quiet, all play again. */
export function toggleMute(hits: Hit[]): Hit[] {
  const mute = hits.some((h) => !h.mute)
  return hits.map((h) => ({ ...h, mute: mute || undefined }))
}

/** Set notes' chance (1 or more = always, stored as missing). */
export const setChance = (hits: Hit[], chance: number): Hit[] => hits.map((h) => ({ ...h, chance: chance >= 1 ? undefined : Math.max(0, chance) }))
