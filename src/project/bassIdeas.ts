import { clamp } from './util'
import { parseKey, seeded, snapToScale } from './piano'
import type { BassNote } from './types'
import { uid } from './sound'

/**
 * Bassline Ideas: writes a bassline from the key, the chop's root notes and the kicks.
 * Pure functions; the same seed always gives the same line. Pitches are MIDI numbers (36 = C2).
 */

/** The lowest and highest note of the bass grid: C1 to E3. */
export const LOW = 24
export const HIGH = 52
/** A sixteenth, the grid of the bass window. */
export const STEP = 0.25
const BAR = 4
const EPS = 1e-4

export type BassKey = { root: number; scale: 'major' | 'minor' }
/** A key like "A minor" as root and scale. Without a key: C minor. */
export function bassKey(key: string | null | undefined): BassKey {
  const k = parseKey(key)
  return k ? { root: k.root, scale: k.minor ? 'minor' : 'major' } : { root: 0, scale: 'minor' }
}
const STEPS = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] }
const mod = (n: number, m: number) => ((n % m) + m) % m

/** The note `steps` scale notes above (or below) a note of the scale. */
export function stepInKey(pitch: number, steps: number, key: BassKey): number {
  const use = STEPS[key.scale]
  const n = snapToScale(pitch, key.root, key.scale)
  const rel = n - key.root
  const i = use.indexOf(mod(rel, 12)) + steps
  return key.root + Math.floor(rel / 12) * 12 + use[mod(i, 7)] + 12 * Math.floor(i / 7)
}
/** A note in the grid, moved by octaves. */
export function intoRange(pitch: number): number {
  while (pitch < LOW) pitch += 12
  while (pitch > HIGH) pitch -= 12
  return pitch
}
/** A note name (0 = C) where a bass sounds full and can still be heard: E1 to D#2. */
const lowNote = (pc: number) => 28 + mod(pc - 28, 12)

// ---------- one note at a time ----------

/** In order, never two at once: a note ends where the next one starts. */
export function oneVoice(notes: BassNote[], length: number): BassNote[] {
  const list = notes.filter((n) => n.beat >= -EPS && n.beat < length - EPS).sort((a, b) => a.beat - b.beat)
  const out: BassNote[] = []
  list.forEach((n, i) => {
    const next = list[i + 1]
    if (next && next.beat - n.beat < EPS) return // the same start: the later one stays
    const end = Math.min(length, next ? next.beat : length)
    out.push(n.beat + n.length > end + EPS ? { ...n, length: end - n.beat } : n)
  })
  return out
}
/** Put a note (or a changed one) into the line: what it covers makes room. */
export function putNote(notes: BassNote[], note: BassNote, length: number): BassNote[] {
  const end = note.beat + note.length
  return oneVoice([...notes.filter((n) => n.id !== note.id && !(n.beat >= note.beat - EPS && n.beat < end - EPS)), note], length)
}
/** Does b slide out of a? Notes that touch do. */
export const touches = (a: BassNote | undefined, b: BassNote) => !!a && Math.abs(a.beat + a.length - b.beat) < 0.02

// ---------- locks ----------

const lockedAt = (locks: number[], beat: number) => locks.includes(Math.floor(beat + EPS))
/** New notes for the open beats, the old ones in the locked beats. */
export function keepLocked(old: BassNote[], fresh: BassNote[], locks: number[], length: number): BassNote[] {
  if (!locks.length) return oneVoice(fresh, length)
  const kept = old.filter((n) => lockedAt(locks, n.beat))
  const open = fresh.filter((n) => !lockedAt(locks, n.beat) && !kept.some((k) => n.beat > k.beat - EPS && n.beat < k.beat + k.length - EPS))
  return oneVoice([...kept, ...open], length)
}

// ---------- the ideas ----------

export type IdeaInput = {
  key: BassKey
  /** Beats, whole bars. */
  length: number
  /** Where the kick hits, in beats. Empty = a groove of its own. */
  kicks: number[]
  /** The chop's root note in each half bar (0 = C). Missing = the key's. */
  roots?: number[]
  /** 0 simple … 1 wild. */
  wild: number
  seed: number
}

/** Grooves for when there is no kick (sixteenths of a bar). */
const GROOVES = [
  [0, 6, 10],
  [0, 8, 11],
  [0, 3, 8],
  [0, 7, 10],
]

export function bassIdea({ key, length, kicks, roots, wild, seed }: IdeaInput): BassNote[] {
  const r = seeded(seed * 7919 + 13)
  const w = clamp(wild, 0, 1)
  const bars = Math.max(1, Math.round(length / BAR))
  const groove = GROOVES[Math.floor(r() * GROOVES.length)]
  const kickSteps = (bar: number) => {
    const own = kicks.map((k) => Math.round(k / STEP)).filter((s) => s >= bar * 16 && s < (bar + 1) * 16).map((s) => s - bar * 16)
    return new Set(kicks.length ? own : groove)
  }
  const rootAt = (step: number) => snapToScale(roots?.[Math.floor(step / 8)] ?? key.root, key.root, key.scale)

  // The rhythm, bar by bar. Every second bar answers the one before with the same rhythm, less often when it gets wild.
  const rhythm = (bar: number) => {
    const ks = kickSteps(bar)
    const most = Math.round(2 + w * 6)
    const chance = (s: number) => {
      if (s === 0) return 2
      if (ks.has(s)) return 1 - (s % 2) * 0.3 * (1 - w)
      if (s === 8) return 0.3
      // The snare's place stays free, mostly.
      if (s === 4 || s === 12) return w * 0.15
      return s % 2 ? w * w * 0.3 : w * 0.45
    }
    const hits = Array.from({ length: 16 }, (_, s) => ({ s, p: chance(s), x: r() })).filter((h) => h.x < h.p)
    return hits
      .sort((a, b) => b.p - a.p || a.x - b.x)
      .slice(0, most)
      .map((h) => h.s)
      .sort((a, b) => a - b)
  }
  const plans: { s: number; d: number; oct: number }[][] = []
  for (let bar = 0; bar < bars; bar++) {
    const again = bar % 2 === 1 && r() > w * 0.6 && [...kickSteps(bar)].join() === [...kickSteps(bar - 1)].join()
    const from = again ? plans[bar - 1] : null
    const plan = from
      ? from.map((x) => ({ ...x }))
      : rhythm(bar).map((s) => {
          // Scale steps above the chop's root: root, fifth, octave, third, seventh, second.
          const first = s === 0 || s === 8
          const bag: [number, number, number][] = [
            [0, 0, first ? 3 : 1.3 - w * 0.6],
            [4, 0, first ? w * 0.2 : 0.25 + w * 0.4],
            [0, 1, first ? 0 : 0.08 + w * 0.7],
            [2, 0, first ? 0 : 0.08 + w * 0.35],
            [6, -1, first ? 0 : w * 0.45],
            [1, 0, first ? 0 : w * 0.25],
          ]
          let x = r() * bag.reduce((sum, b) => sum + b[2], 0)
          const [d, oct] = bag.find((b) => (x -= b[2]) < 0) ?? bag[0]
          return { s, d, oct }
        })
    // The end of an answer leads on: another last note.
    if (from && plan.length > 1 && r() < 0.35 + w * 0.5) plan[plan.length - 1].d = [4, 1, 6, 2][Math.floor(r() * 4)]
    plans.push(plan)
  }

  const flat = plans.flatMap((p, bar) => p.map((x) => ({ ...x, step: bar * 16 + x.s, kick: kickSteps(bar).has(x.s) })))
  const notes: BassNote[] = flat.map((x, i) => {
    const gap = (flat[i + 1]?.step ?? bars * 16) - x.step
    let pitch = stepInKey(lowNote(rootAt(x.step)), x.d, key) + x.oct * 12
    // Walk into a new root from the note beside it.
    const next = flat[i + 1]
    if (next && x.s !== 0 && rootAt(next.step) !== rootAt(x.step) && r() < 0.15 + w * 0.6) pitch = stepInKey(lowNote(rootAt(next.step)), r() < 0.5 ? -1 : 1, key)
    // Touching the next note means sliding into it. Otherwise a little air.
    const slides = !!next && r() < w * 0.45
    const short = !slides && gap > 2 && r() < 0.15 + w * 0.35
    const len = slides ? gap : short ? 2 : gap > 1 ? gap - 1 : gap * 0.8
    return { id: uid(), beat: x.step * STEP, length: len * STEP, pitch: intoRange(pitch), v: x.s === 0 ? 1 : x.kick ? 0.9 : 0.72 }
  })
  return oneVoice(notes, bars * BAR)
}
