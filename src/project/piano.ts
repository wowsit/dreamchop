import type { Hit } from './types'
import { uid } from './sound'

/**
 * Piano roll music helpers. Pitches are semitones from the pad's own note, which counts as C.
 * Pure functions on hits, so they can be tested without audio.
 */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
/** The pad's own note is C4. */
export const noteName = (n: number) => `${NOTE_NAMES[((n % 12) + 12) % 12]}${4 + Math.floor(n / 12)}`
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

export const inScale = (n: number, root: number, scale: string) => (SCALES[scale] ?? SCALES.off).steps.includes((((n - root) % 12) + 12) % 12)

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

/** Stack every other note of the scale on top of n (n is first snapped into the scale). */
function scaleChord(n: number, root: number, scale: string, size: number): number[] {
  const steps = (SCALES[scale] ?? SCALES.major).steps
  // A scale with every note has no chords of its own: use major.
  const use = steps.length === 12 ? SCALES.major.steps : steps
  const base = snapToScale(n, root, steps.length === 12 ? 'major' : scale)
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

/** Chord progressions in scale degrees (1 = the scale's root chord). */
export const PROGRESSIONS: { name: string; degrees: number[] }[] = [
  { name: 'Pop (1 5 6 4)', degrees: [1, 5, 6, 4] },
  { name: 'Sad pop (6 4 1 5)', degrees: [6, 4, 1, 5] },
  { name: '50s (1 6 4 5)', degrees: [1, 6, 4, 5] },
  { name: 'Jazz (2 5 1)', degrees: [2, 5, 1, 1] },
  { name: 'Epic (1 6 3 7)', degrees: [1, 6, 3, 7] },
  { name: 'Dark (1 4 5 1)', degrees: [1, 4, 5, 1] },
  { name: 'Dreamy (1 3 4 4)', degrees: [1, 3, 4, 4] },
  { name: 'Canon (1 5 6 3 4 1 4 5)', degrees: [1, 5, 6, 3, 4, 1, 4, 5] },
]

/** A progression's chords, one per `each` beats from `start`, as new notes. */
export function progressionHits(pad: number, degrees: number[], root: number, scale: string, start: number, each: number, seventh = false, low = -12): Hit[] {
  const steps = (SCALES[scale] ?? SCALES.major).steps
  const use = steps.length >= 7 && steps.length < 12 ? steps : SCALES.major.steps
  const sc = steps.length >= 7 && steps.length < 12 ? scale : 'major'
  const out: Hit[] = []
  degrees.forEach((d, i) => {
    const n = root + low + use[(d - 1) % use.length]
    for (const p of scaleChord(n, root, sc, seventh ? 4 : 3)) out.push({ id: uid(), pad, beat: start + i * each, length: each, pitch: p })
  })
  return out
}

const snapTo = (b: number, grid: number) => Math.round(b / grid) * grid

/** Notes that start together (within a hair) are one chord. */
function chordsOf(hits: Hit[]): Hit[][] {
  const sorted = [...hits].sort((a, b) => a.beat - b.beat || (a.pitch ?? 0) - (b.pitch ?? 0))
  const out: Hit[][] = []
  for (const h of sorted) {
    const last = out[out.length - 1]
    if (last && Math.abs(last[0].beat - h.beat) < 1e-3) last.push(h)
    else out.push([h])
  }
  return out
}

/** Arpeggio: each chord becomes its notes one after another, every `rate` beats, for the chord's length. */
export function arpeggiate(hits: Hit[], rate: number, dir: 'up' | 'down' | 'updown'): Hit[] {
  const out: Hit[] = []
  for (const chord of chordsOf(hits)) {
    const len = Math.max(...chord.map((h) => h.length ?? rate))
    let order = [...chord].sort((a, b) => (a.pitch ?? 0) - (b.pitch ?? 0))
    if (dir === 'down') order.reverse()
    if (dir === 'updown' && order.length > 2) order = [...order, ...order.slice(1, -1).reverse()]
    const n = Math.max(1, Math.round(len / rate))
    for (let i = 0; i < n; i++) {
      const src = order[i % order.length]
      out.push({ ...src, id: uid(), beat: chord[0].beat + i * rate, length: rate })
    }
  }
  return out
}

/** Strum: each next note of a chord starts a little later (like a guitar), lowest first. */
export function strum(hits: Hit[], amount: number): Hit[] {
  const out: Hit[] = []
  for (const chord of chordsOf(hits)) {
    const order = [...chord].sort((a, b) => (a.pitch ?? 0) - (b.pitch ?? 0))
    order.forEach((h, i) => {
      const shift = i * amount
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

/** Legato: every note lasts until the next note starts (the last one keeps its length). */
export function legato(hits: Hit[], patternLength: number): Hit[] {
  const starts = [...new Set(hits.map((h) => +h.beat.toFixed(4)))].sort((a, b) => a - b)
  return hits.map((h) => {
    const next = starts.find((s) => s > h.beat + 1e-3)
    return { ...h, length: Math.max(0.05, (next ?? Math.max(patternLength, h.beat + (h.length ?? 1))) - h.beat) }
  })
}

/** Humanize: small random changes in timing (beats) and volume (dB). rnd is for tests. */
export function humanize(hits: Hit[], timing = 0.03, volume = 3, rnd: () => number = Math.random): Hit[] {
  return hits.map((h) => ({ ...h, beat: Math.max(0, h.beat + (rnd() * 2 - 1) * timing), gain: Math.max(-24, Math.min(6, (h.gain ?? 0) + (rnd() * 2 - 1) * volume)) }))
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
