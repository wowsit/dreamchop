import { describe, expect, it } from 'vitest'
import { HIGH, LOW, bassIdea, bassKey, intoRange, keepLocked, oneVoice, putNote, stepInKey, touches, type BassKey, type IdeaInput } from './bassIdeas'
import { happyAccident } from './happyAccident'
import { inScale } from './piano'
import type { BassNote } from './types'

const Am: BassKey = { root: 9, scale: 'minor' }
const note = (id: string, beat: number, length: number, pitch = 33): BassNote => ({ id, beat, length, pitch, v: 0.8 })
const shape = (l: BassNote[]) => l.map(({ beat, length, pitch, v }) => ({ beat, length, pitch, v }))
const overlaps = (l: BassNote[]) => l.some((n, i) => l[i + 1] && n.beat + n.length > l[i + 1].beat + 1e-6)
const idea = (o: Partial<IdeaInput> = {}) => bassIdea({ key: Am, length: 16, kicks: [0, 2.5, 4, 6.5, 8, 10.5, 12, 14.5], wild: 0.4, seed: 5, ...o })

describe('scale logic', () => {
  it('reads keys, also flats, and has one for a song without a key', () => {
    expect(bassKey('A minor')).toEqual(Am)
    expect(bassKey('Bb major')).toEqual({ root: 10, scale: 'major' })
    expect(bassKey(null)).toEqual({ root: 0, scale: 'minor' })
  })
  it('steps through the scale, over the octave and down', () => {
    // A minor from A1 (33): A B C D E F G A
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((s) => stepInKey(33, s, Am))).toEqual([33, 35, 36, 38, 40, 41, 43, 45])
    expect(stepInKey(33, -1, Am)).toBe(31)
    expect(stepInKey(33, -7, Am)).toBe(21)
    // C major from E: F G
    expect([1, 2].map((s) => stepInKey(40, s, { root: 0, scale: 'major' }))).toEqual([41, 43])
  })
  it('a note outside the key goes to the nearest one in it first', () => expect(stepInKey(34, 0, Am)).toBe(33))
  it('keeps notes in the grid by octaves', () => {
    expect(intoRange(LOW - 1)).toBe(LOW + 11)
    expect(intoRange(HIGH + 13)).toBe(HIGH + 1 - 12)
  })
})

describe('one note at a time', () => {
  it('a note ends where the next one starts, and at the end of the line', () => {
    expect(shape(oneVoice([note('b', 2, 9), note('a', 0, 3)], 4)).map((n) => n.length)).toEqual([2, 2])
  })
  it('a new note makes room for itself', () => {
    const line = putNote([note('a', 0, 2), note('b', 2, 1), note('c', 3.5, 0.5)], note('n', 1, 2), 4)
    expect(line.map((n) => n.id)).toEqual(['a', 'n', 'c'])
    expect(line[0].length).toBe(1)
  })
  it('only touching notes slide', () => {
    expect(touches(note('a', 0, 1), note('b', 1, 1))).toBe(true)
    expect(touches(note('a', 0, 0.75), note('b', 1, 1))).toBe(false)
  })
})

describe('bassline ideas', () => {
  const all = [0, 0.25, 0.5, 0.75, 1].flatMap((wild) => Array.from({ length: 30 }, (_, seed) => ({ wild, seed, line: idea({ wild, seed }) })))
  it('150 lines: every note in the key and the grid, one at a time, and something on beat 1', () => {
    for (const { line } of all) {
      expect(line.length).toBeGreaterThan(0)
      expect(line[0].beat).toBe(0)
      expect(line.every((n) => inScale(n.pitch, 9, 'minor') && n.pitch >= LOW && n.pitch <= HIGH && n.length > 0 && n.beat + n.length <= 16 + 1e-6)).toBe(true)
      expect(overlaps(line)).toBe(false)
    }
  })
  it('the same seed gives the same line, another seed another one', () => {
    expect(shape(idea({ seed: 7 }))).toEqual(shape(idea({ seed: 7 })))
    expect(new Set(Array.from({ length: 20 }, (_, seed) => JSON.stringify(shape(idea({ seed }))))).size).toBeGreaterThan(15)
  })
  it('simple lines sit on the kicks, wild ones have more notes', () => {
    const count = (w: number) => all.filter((x) => x.wild === w).reduce((n, x) => n + x.line.length, 0) / 30
    expect(count(1)).toBeGreaterThan(count(0) * 1.4)
    const kicks = [0, 2.5, 4, 6.5, 8, 10.5, 12, 14.5]
    const simple = all.filter((x) => x.wild === 0).flatMap((x) => x.line)
    expect(simple.filter((n) => kicks.includes(n.beat)).length / simple.length).toBeGreaterThan(0.85)
  })
  it('each bar starts on the root note the chop has there', () => {
    // Am, F, C, G, one bar each.
    const roots = [9, 9, 5, 5, 0, 0, 7, 7]
    const line = idea({ roots, wild: 0 })
    expect([0, 4, 8, 12].map((b) => line.find((n) => n.beat === b)!.pitch % 12)).toEqual([9, 5, 0, 7])
  })
  it('works without kicks and for any number of bars', () => {
    for (const length of [4, 8, 32]) expect(idea({ kicks: [], length }).length).toBeGreaterThan(length / 4)
  })
  it('locked beats keep their notes, the rest is new', () => {
    const old = [note('keep', 4, 1, 40), note('go', 9, 1)]
    const line = keepLocked(old, idea({ seed: 3 }), [4, 5], 16)
    expect(line.filter((n) => n.beat >= 4 && n.beat < 6)).toEqual([old[0]])
    expect(line.some((n) => n.id === 'go')).toBe(false)
    expect(overlaps(line)).toBe(false)
  })
})

describe('happy accident', () => {
  it('200 accidents: something changes, in the key, one note at a time, locked beats untouched', () => {
    const line = idea()
    const locks = [0, 1, 2, 3, 8]
    const held = (l: BassNote[]) => l.filter((n) => locks.includes(Math.floor(n.beat)))
    for (let seed = 0; seed < 200; seed++) {
      const r = happyAccident(line, { key: Am, length: 16, locks, seed })
      expect(shape(r.notes)).not.toEqual(shape(line))
      expect(held(r.notes)).toEqual(held(line))
      expect(r.notes.every((n) => inScale(n.pitch, 9, 'minor') && n.pitch >= LOW && n.pitch <= HIGH)).toBe(true)
      expect(overlaps(r.notes)).toBe(false)
      // Small: most of the line stays.
      const same = r.notes.filter((n) => line.some((o) => o.id === n.id && o.pitch === n.pitch && o.beat === n.beat)).length
      expect(same).toBeGreaterThan(line.length / 2)
    }
  })
  it('with everything locked nothing changes', () => {
    const line = idea()
    expect(happyAccident(line, { key: Am, length: 16, locks: Array.from({ length: 16 }, (_, i) => i), seed: 1 })).toEqual({ notes: line, changed: [] })
  })
})
