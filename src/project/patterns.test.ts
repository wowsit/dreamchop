import { beforeEach, describe, expect, it } from 'vitest'
import {
  addHit,
  clearKitPad,
  deletePattern,
  duplicatePattern,
  isKit,
  newPattern,
  patternById,
  removeHits,
  setHit,
  setKitLinked,
  setKitPad,
  updatePattern,
} from './patterns'
import { extFor, extendCut, gapToNext, hitBeats, hitPatch, padBeats } from './hits'
import { clipEvents } from './events'
import { addPatternClip } from './playlist'
import { arr, makeSong, project, st, withSongs } from '../test/helpers'
import { KIT_ID, PAD_COLORS, newArrangement, type Hit, type Pattern } from '../store'

// Pad 0: 2 s (3 beats at 90 BPM). Pad 1: 0.5 s (0.75 beats).
const song = makeSong('s1', [{ start: 0, end: 2, sound: { gain: -1 } }, { start: 2, end: 2.5, sound: {} }])
const pat = (id: string) => patternById(id)!
const hits = (id: string) => pat(id).hits.map((h) => [h.pad, h.beat, h.length])

beforeEach(() => withSongs([song], 90))

describe('Kit pads', () => {
  it('setKitPad links a song pad; clearKitPad empties the slot', () => {
    setKitPad(2, 's1', 1)
    expect(project().kit.pads[2]).toEqual({ songId: 's1', pad: 1, linked: true })
    clearKitPad(2)
    expect(project().kit.pads[2]).toBeNull()
  })

  it('unlinking keeps a copy of the song pad; linking again keeps that copy around', () => {
    setKitPad(0, 's1', 0)
    setKitLinked(0, false)
    expect(project().kit.pads[0]).toEqual({ songId: 's1', pad: 0, linked: false, cut: { start: 0, end: 2, sound: { gain: -1 } } })
    // the copy is its own: changing the song pad doesn't change it
    st().update((p) => {
      p.songs[0].pads[0]!.sound = { gain: 5 }
    })
    expect(project().kit.pads[0]!.cut!.sound).toEqual({ gain: -1 })
    setKitLinked(0, true)
    expect(project().kit.pads[0]).toMatchObject({ linked: true, cut: { sound: { gain: -1 } } })
    setKitLinked(0, false)
    expect(project().kit.pads[0]!.cut!.sound).toEqual({ gain: -1 })
  })

  it('setKitLinked on an empty slot does nothing', () => {
    const before = project()
    setKitLinked(5, false)
    expect(project()).toBe(before)
  })

  it('isKit', () => {
    expect(isKit(KIT_ID)).toBe(true)
    expect(isKit('s1')).toBe(false)
  })
})

describe('takes (patterns)', () => {
  it('newPattern numbers takes per kind, picks a color and opens it', () => {
    const a = newPattern('s1')
    const b = newPattern('s1', 2, 3)
    const c = newPattern(KIT_ID, 1, 4, 'Beat')
    expect(pat(a)).toEqual({ id: a, name: 'Take 1', color: PAD_COLORS[0], bank: 's1', length: 4, hits: [] })
    expect(pat(b)).toMatchObject({ name: 'Take 2', color: PAD_COLORS[1], length: 6 })
    expect(pat(c)).toMatchObject({ name: 'Beat 1', bank: KIT_ID })
    expect(st().patternId).toBe(c)
    expect(patternById(null)).toBeUndefined()
    expect(patternById('nope')).toBeUndefined()
  })

  it('addHit keeps hits in beat order', () => {
    const p = newPattern('s1')
    addHit(p, 0, 2)
    addHit(p, 1, 0.5)
    addHit(p, 0, 1)
    expect(hits(p)).toEqual([
      [1, 0.5, undefined],
      [0, 1, undefined],
      [0, 2, undefined],
    ])
  })

  it('a new hit of the same pad cuts a longer hit before it', () => {
    const p = newPattern('s1')
    const h = addHit(p, 0, 0)
    setHit(p, h, { length: 3 })
    addHit(p, 1, 1) // other pad: no cut
    addHit(p, 0, 2)
    expect(hits(p)[0]).toEqual([0, 0, 2])
    addHit(p, 0, 5) // after the end of the first: no cut
    expect(hits(p)[0]).toEqual([0, 0, 2])
  })

  it('setHit changes a hit and sorts again; removeHits drops hits', () => {
    const p = newPattern('s1')
    const a = addHit(p, 0, 0)
    const b = addHit(p, 1, 1)
    setHit(p, a, { beat: 3, gain: -2 })
    expect(pat(p).hits.map((h) => h.id)).toEqual([b, a])
    expect(pat(p).hits[1].gain).toBe(-2)
    removeHits(p, [b])
    expect(pat(p).hits.map((h) => h.id)).toEqual([a])
  })

  it('recording a run of hits with one key is one undo step', () => {
    const p = newPattern('s1')
    st().endGesture()
    const steps = st().past.length
    for (const b of [0, 1, 2, 3]) addHit(p, 0, b, 'rec')
    expect(st().past.length).toBe(steps + 1)
    st().undo()
    expect(pat(p).hits).toEqual([])
  })

  it('updatePattern on a missing pattern changes nothing', () => {
    const before = project()
    updatePattern('nope', (x) => void (x.length = 99))
    expect(project()).toBe(before)
  })

  it('duplicatePattern makes an independent copy with new hit ids', () => {
    const p = newPattern('s1')
    const h = addHit(p, 0, 1)
    const c = duplicatePattern(p)!
    expect(pat(c)).toMatchObject({ name: 'Take 1 copy', bank: 's1', length: 4 })
    expect(pat(c).hits[0]).toMatchObject({ pad: 0, beat: 1 })
    expect(pat(c).hits[0].id).not.toBe(h)
    expect(st().patternId).toBe(c)
    setHit(c, pat(c).hits[0].id, { beat: 2 })
    expect(pat(p).hits[0].beat).toBe(1)
    expect(duplicatePattern('nope')).toBeUndefined()
  })

  it('deletePattern removes its blocks in every arrangement and opens another take', () => {
    const a = newPattern('s1')
    const b = newPattern('s1')
    st().update((p) => {
      p.arrangements.push(newArrangement('Arrangement 2'))
    })
    addPatternClip(b, arr().tracks[0].id, 0)
    addPatternClip(a, arr().tracks[1].id, 0)
    st().update((p) => {
      const second = p.arrangements[1]
      second.clips.push({ id: 'x', trackId: second.tracks[0].id, songId: 's1', pad: 0, patternId: b, start: 0, length: 4, offset: 0, soundRef: 'r' })
    })
    st().set({ patternId: b })
    deletePattern(b)
    expect(project().patterns.map((x) => x.id)).toEqual([a])
    expect(project().arrangements[0].clips.map((c) => c.patternId)).toEqual([a])
    expect(project().arrangements[1].clips).toEqual([])
    expect(st().patternId).toBe(a)
    deletePattern(a)
    expect(st().patternId).toBeNull()
  })
})

describe('hit lengths', () => {
  const mk = (hs: Partial<Hit>[], length = 4): Pattern => ({
    id: 'p',
    name: 'P',
    color: '#000',
    bank: 's1',
    length,
    hits: hs.map((h, i) => ({ id: `h${i}`, pad: 0, beat: 0, ...h })),
  })

  it('padBeats: the pad’s sound length in beats (with pitch); 1 for a missing pad', () => {
    expect(padBeats(project(), 's1', 0)).toBe(3)
    expect(padBeats(project(), 's1', 0, 12)).toBeCloseTo(1.5)
    expect(padBeats(project(), 's1', 1, 0, 0.5)).toBeCloseTo(1.5)
    expect(padBeats(project(), 's1', 9)).toBe(1)
  })

  it('gapToNext goes round the loop', () => {
    const p = mk([{ beat: 0 }, { beat: 3 }, { pad: 1, beat: 1 }])
    expect(gapToNext(p, p.hits[0])).toBe(3)
    expect(gapToNext(p, p.hits[1])).toBe(1)
    // alone: the whole loop
    expect(gapToNext(p, p.hits[2])).toBe(4)
    // a free-length take (length 0) does not wrap
    const free = mk([{ beat: 0 }, { beat: 3 }], 0)
    expect(gapToNext(free, free.hits[1])).toBe(Infinity)
  })

  it('hitBeats: own length, what is left of the sound, or the next hit of the pad', () => {
    const p = mk([{ beat: 0 }, { beat: 2 }, { pad: 1, beat: 1 }, { beat: 3, length: 0.5, trim: 0.5 }], 8)
    expect(hitBeats(project(), p, p.hits[0])).toBe(2)
    expect(hitBeats(project(), p, p.hits[2])).toBe(0.75)
    expect(hitBeats(project(), p, p.hits[3])).toBe(0.5)
    // trim shortens what is left: 3 beats − 0.75 beats of trim
    expect(hitBeats(project(), mk([{ trim: 0.5 }]), mk([{ trim: 0.5 }]).hits[0])).toBe(2.25)
  })

  it('extendCut adds song after the pad (before it when reversed), within the song', () => {
    const s = project().songs[0]
    expect(extendCut({ start: 2, end: 2.5 }, 1, s)).toEqual({ start: 2, end: 3.5 })
    expect(extendCut({ start: 2, end: 2.5 }, 5, s, true)).toEqual({ start: 0, end: 2.5 })
    expect(extendCut({ start: 29, end: 29.5 }, 5, s)).toEqual({ start: 29, end: 30 })
    const c = { start: 1, end: 2 }
    expect(extendCut(c, 0, s)).toBe(c)
  })

  it('extFor: seconds of extra song a hit needs to last that long, in 0.05 s steps', () => {
    const h: Hit = { id: 'h', pad: 1, beat: 0 }
    expect(extFor(project(), 's1', h, 0.5)).toBe(0)
    expect(extFor(project(), 's1', h, 1.5)).toBeCloseTo(0.5)
    expect(extFor(project(), 's1', h, 1.6)).toBeCloseTo(0.6)
    expect(extFor(project(), 's1', { ...h, pad: 9 }, 4)).toBe(0)
  })

  it('hitPatch only for gain or pitch', () => {
    expect(hitPatch({ id: 'h', pad: 0, beat: 0 })).toBeUndefined()
    expect(hitPatch({ id: 'h', pad: 0, beat: 0, gain: 0, pitch: 0 })).toBeUndefined()
    expect(hitPatch({ id: 'h', pad: 0, beat: 0, gain: 2 })).toEqual({ gain: 2, pitch: undefined })
  })
})

describe('take blocks in the playlist', () => {
  it('repeat the take across the block; a pad’s next hit cuts the one before', () => {
    const p = newPattern('s1')
    addHit(p, 0, 0)
    addHit(p, 1, 1)
    const id = addPatternClip(p, arr().tracks[0].id, 8)
    st().update((x) => {
      x.arrangements[0].clips[0].length = 8
    })
    const clip = arr().clips.find((c) => c.id === id)!
    const ev = clipEvents(project(), arr(), clip).sort((a, b) => a.startBeat - b.startBeat)
    expect(ev.map((e) => [e.pad, e.startBeat, e.lengthBeats])).toEqual([
      [0, 8, 4],
      [1, 9, 4],
      [0, 12, 4],
      [1, 13, 3],
    ])
    expect(ev[0].sound.gain).toBe(-1)
    expect(ev.every((e) => e.trackId === arr().tracks[0].id)).toBe(true)
  })

  it('a block of a deleted take plays nothing', () => {
    const p = newPattern('s1')
    addHit(p, 0, 0)
    addPatternClip(p, arr().tracks[0].id, 0)
    const clip = structuredClone(arr().clips[0])
    st().update((x) => {
      x.patterns = []
    })
    expect(clipEvents(project(), arr(), clip)).toEqual([])
  })
})
