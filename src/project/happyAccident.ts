import { intoRange, oneVoice, STEP, stepInKey, type BassKey } from './bassIdeas'
import { seeded } from './piano'
import { uid } from './sound'
import type { BassNote } from './types'

/**
 * Happy Accident: one to a few small changes to a bassline. They stay in the key and off the locked
 * beats, and the line stays one note at a time. Returns the new notes and which ones changed.
 */
export function happyAccident(notes: BassNote[], o: { key: BassKey; length: number; locks: number[]; seed: number }): { notes: BassNote[]; changed: string[] } {
  const r = seeded(o.seed * 104729 + 7)
  const locked = (beat: number) => o.locks.includes(Math.floor(beat + 1e-4))
  const any = <T,>(list: T[]) => list[Math.floor(r() * list.length)]
  /** No note starts here, and it may change. */
  const free = (list: BassNote[], beat: number) => beat >= 0 && beat < o.length && !locked(beat) && !list.some((n) => Math.abs(n.beat - beat) < 0.01)
  const changed = new Set<string>()
  let now = oneVoice(notes, o.length)

  const moves: ((n: BassNote, i: number) => BassNote[] | null)[] = [
    // An octave up, or back down.
    (n) => now.map((x) => (x === n ? { ...x, pitch: intoRange(x.pitch + (x.pitch >= 40 ? -12 : 12)) } : x)),
    // The note beside it in the key.
    (n) => now.map((x) => (x === n ? { ...x, pitch: intoRange(stepInKey(x.pitch, r() < 0.5 ? -1 : 1, o.key)) } : x)),
    // The fifth.
    (n) => now.map((x) => (x === n ? { ...x, pitch: intoRange(stepInKey(x.pitch, 4, o.key)) } : x)),
    // A sixteenth early or late. The first note of the line stays.
    (n) => {
      const to = n.beat + (r() < 0.5 ? -STEP : STEP)
      return n.beat < 0.01 || !free(now, to) ? null : now.map((x) => (x === n ? { ...x, beat: to } : x))
    },
    // A quick note leading into it.
    (n) => {
      const at = n.beat - STEP
      if (!free(now, at)) return null
      const extra: BassNote = { id: uid(), beat: at, length: STEP * 0.8, pitch: intoRange(stepInKey(n.pitch, any([-1, 1, 2, -3]), o.key)), v: 0.65 }
      changed.add(extra.id)
      return [...now, extra]
    },
    // It slides into the next one.
    (n, i) => {
      const next = now[i + 1]
      return !next || next.pitch === n.pitch || next.beat - n.beat - n.length < 0.02 ? null : now.map((x) => (x === n ? { ...x, length: next.beat - x.beat } : x))
    },
    // Shorter.
    (n) => (n.length <= STEP ? null : now.map((x) => (x === n ? { ...x, length: Math.max(STEP * 0.8, x.length / 2) } : x))),
    // A rest instead of a soft note.
    (n) => (n.v >= 0.9 || now.length < 4 ? null : now.filter((x) => x !== n)),
  ]

  const want = Math.max(1, Math.min(4, Math.round(now.length / 5)))
  let done = 0
  for (let tries = 0; tries < 40 && done < want; tries++) {
    const open = now.filter((n) => !locked(n.beat) && !changed.has(n.id))
    if (!open.length) break
    const n = any(open)
    const before = now
    const next = any(moves)(n, now.indexOf(n))
    if (!next) continue
    changed.add(n.id)
    // A locked note is never shortened by its neighbour.
    const put = oneVoice(next, o.length)
    if (before.some((x) => locked(x.beat) && put.find((y) => y.id === x.id)?.length !== x.length)) {
      changed.delete(n.id)
      continue
    }
    now = put
    done++
  }
  return { notes: now, changed: [...changed].filter((id) => now.some((n) => n.id === id)) }
}
