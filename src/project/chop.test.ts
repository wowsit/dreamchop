import { beforeEach, describe, expect, it } from 'vitest'
import {
  canJoin,
  chopEvents,
  copyOf,
  cutPieces,
  deletePieces,
  duplicatePieces,
  fitEach,
  fitEdges,
  fitPieces,
  joinNext,
  joinPieces,
  layout,
  movePieces,
  niceLength,
  pastePieces,
  resetChop,
  setMeter,
  setPieceFx,
  setPieceLength,
  setSlices,
  slicePatch,
  sliceCut,
  sourceOf,
  startChop,
  totalOf,
  trimPiece,
  moveCut,
  type Laid,
} from './chop'
import { addClip, addPatternClip, resizeClip, setClipSound, splitClips } from './playlist'
import { newFx } from './fxList'
import { SEAM, fxTail } from './sound'
import { clipEvents } from './events'
import { newPattern } from './patterns'
import { arr, makeSong, project, st, withSongs } from '../test/helpers'
import type { ChopSlice } from './types'

// Pad 0 plays 1…3 s of the song (2 s). At 90 BPM that is 3 beats; 1 s = 1.5 beats.
const song = makeSong('s1', [{ start: 1, end: 3, sound: {} }, { start: 4, end: 6, sound: { reverse: true } }])
let id: string
const clip = () => arr().clips.find((c) => c.id === id)!
const slices = () => clip().chop!.slices
const lay = () => layout(project(), arr(), clip())

beforeEach(() => {
  withSongs([song], 90)
  id = addClip('s1', 0, arr().tracks[0].id, 0, 2)
})

/** Chop the clip and cut it once at 1 s: two pieces 0…1 and 1…2. */
function twoPieces() {
  startChop(id)
  const [made] = cutPieces(id, [1])
  return [slices()[0].id, made]
}

describe('starting and resetting a chop', () => {
  it('startChop gives the clip one piece: what it plays now', () => {
    startChop(id)
    expect(clip().chop).toEqual({ slices: [{ id: expect.any(String), from: 0, to: 2, beat: 0, n: 1 }], orig: { length: 3, offset: 0 } })
  })

  it('a trimmed clip starts with just the part it plays', () => {
    resizeClip(id, 'left', 1.5, structuredClone(clip()), 3, 90, 'l') // offset 1 s
    startChop(id)
    expect(slices()[0]).toMatchObject({ from: 1, to: 2 })
    expect(clip().chop!.orig).toEqual({ length: 1.5, offset: 1 })
  })

  it('does nothing for pattern blocks, missing clips or a clip too short to chop', () => {
    const pat = newPattern('s1')
    const pid = addPatternClip(pat, arr().tracks[1].id, 0)
    startChop(pid)
    startChop('missing')
    expect(arr().clips.find((c) => c.id === pid)!.chop).toBeUndefined()
    const tiny = addClip('s1', 0, arr().tracks[2].id, 0, 0) // 1/16 beat ≈ 0.0417 s, still choppable
    startChop(tiny)
    expect(arr().clips.find((c) => c.id === tiny)!.chop).toBeDefined()
  })

  it('a second startChop on a chopped clip changes nothing', () => {
    startChop(id)
    const before = project()
    startChop(id)
    expect(project()).toBe(before)
  })

  it('fills in missing beats of older chops', () => {
    startChop(id)
    st().update((p) => {
      const c = p.arrangements[0].clips[0]
      c.chop!.slices = [
        { id: 'a', from: 0, to: 1 },
        { id: 'b', from: 1, to: 2 },
      ]
    })
    startChop(id)
    expect(slices().map((s) => [s.id, s.beat, s.n])).toEqual([
      ['a', 0, 1],
      ['b', 1.5, 2],
    ])
  })

  it('resetChop brings back the clip as it was', () => {
    resizeClip(id, 'left', 1.5, structuredClone(clip()), 3, 90, 'l')
    startChop(id)
    cutPieces(id, [0.5])
    resetChop(id)
    expect(clip().chop).toBeUndefined()
    expect(clip()).toMatchObject({ length: 1.5, offset: 1 })
  })
})

describe('layout', () => {
  it('lays pieces at their beat, or right after the one before when they have none', () => {
    startChop(id)
    const l = layout(project(), arr(), clip(), [
      { id: 'a', from: 0, to: 1, beat: 0 },
      { id: 'b', from: 0.5, to: 1 },
      { id: 'c', from: 1, to: 2, beat: 3 },
    ])
    expect(l.map((x) => [x.at, x.dur])).toEqual([
      [0, 1],
      [1, 0.5],
      [2, 1],
    ])
    expect(totalOf(l)).toBe(3)
  })

  it('a piece pitched up in tape style plays shorter', () => {
    startChop(id)
    const [x] = layout(project(), arr(), clip(), [{ id: 'a', from: 0, to: 2, beat: 0, pitch: 12 }])
    expect(x.lf).toBeCloseTo(0.5)
    expect(x.dur).toBeCloseTo(1)
  })

  it('slicePatch only carries what the piece sets', () => {
    expect(slicePatch({ id: 'a', from: 0, to: 1 })).toEqual({})
    expect(slicePatch({ id: 'a', from: 0, to: 1, reverse: true, pitch: 3, gain: -2, mute: true })).toEqual({ reverse: true, pitch: 3, gain: -2 })
  })

  it('sourceOf and sliceCut map pieces back to song time (also reversed)', () => {
    startChop(id)
    const src = sourceOf(project(), arr(), clip())!
    expect(src).toMatchObject({ len: 2, rev: false })
    expect(src.songAt(0.5)).toBe(1.5)
    expect(sliceCut(project(), arr(), clip(), { id: 'x', from: 0.5, to: 1 })).toMatchObject({ start: 1.5, end: 2 })

    const rid = addClip('s1', 1, arr().tracks[1].id, 0, 2) // pad 1 is reversed (4…6 s)
    const rc = arr().clips.find((c) => c.id === rid)!
    expect(sourceOf(project(), arr(), rc)!.songAt(0.5)).toBe(5.5)
    expect(sliceCut(project(), arr(), rc, { id: 'x', from: 0.5, to: 1 })).toMatchObject({ start: 5, end: 5.5 })
  })
})

describe('editing pieces', () => {
  it('cutPieces splits at played times; new pieces get the next number', () => {
    const [a, b] = twoPieces()
    expect(slices()).toEqual([
      { id: a, from: 0, to: 1, beat: 0, n: 1 },
      { id: b, from: 1, to: 2, beat: 1.5, n: 2 },
    ])
    expect(clip().length).toBe(3)
  })

  it('cutPieces ignores times at the edges and only cuts the pieces asked for', () => {
    const [a, b] = twoPieces()
    expect(cutPieces(id, [0, 1, 2])).toEqual([])
    expect(cutPieces(id, [])).toEqual([])
    const made = cutPieces(id, [0.5, 1.5], [b])
    expect(made).toHaveLength(1)
    expect(slices().map((s) => [s.from, s.to])).toEqual([
      [0, 1],
      [1, 1.5],
      [1.5, 2],
    ])
    expect(slices()[0].id).toBe(a)
  })

  it('cutting a reversed piece splits its source from the end', () => {
    startChop(id)
    setSlices(id, [slices()[0].id], () => ({ reverse: true }))
    cutPieces(id, [0.5])
    expect(slices().map((s) => [s.from, s.to])).toEqual([
      [1.5, 2],
      [0, 1.5],
    ])
  })

  it('joinNext joins pieces that continue each other', () => {
    const [a, b] = twoPieces()
    expect(joinNext(id, b)).toBeNull() // nothing after it
    expect(joinNext(id, a)).toBe(a)
    expect(slices()).toEqual([{ id: a, from: 0, to: 2, beat: 0, n: 1 }])
  })

  it('canJoin needs touching pieces with the same settings that continue in the source', () => {
    const l = (x: Partial<Laid>): Laid => ({ id: 'x', from: 0, to: 1, at: 0, dur: 1, lf: 1, ...x })
    const a = l({})
    expect(canJoin(a, l({ from: 1, to: 2, at: 1 }))).toBe(true)
    expect(canJoin(a, undefined)).toBe(false)
    expect(canJoin(a, l({ from: 1, to: 2, at: 1.5 }))).toBe(false) // gap
    expect(canJoin(a, l({ from: 1.2, to: 2, at: 1 }))).toBe(false) // source jumps
    expect(canJoin(a, l({ from: 1, to: 2, at: 1, gain: 3 }))).toBe(false)
    expect(canJoin(a, l({ from: 1, to: 2, at: 1, mute: true }))).toBe(false)
    // reversed: the next piece comes before it in the source
    expect(canJoin(l({ from: 1, to: 2, reverse: true }), l({ from: 0, to: 1, at: 1, reverse: true }))).toBe(true)
  })

  it('movePieces moves from where the drag began; the clip grows to fit', () => {
    const [, b] = twoPieces()
    const from = structuredClone(slices())
    expect(movePieces(id, from, [b], 1, 'mv')).toEqual([b])
    expect(slices()[1].beat).toBe(2.5)
    expect(clip().length).toBeCloseTo(4)
    // can't go before the clip start
    movePieces(id, from, [b], -10, 'mv')
    expect(slices()[1].beat).toBe(0)
    expect(movePieces(id, from, ['nope'], 1)).toEqual([])
  })

  it('movePieces with copy keeps the originals and numbers the copies', () => {
    const [, b] = twoPieces()
    movePieces(id, structuredClone(slices()), [b], 1, undefined, ['copy'])
    expect(slices().map((s) => [s.id, s.beat, s.n])).toEqual([
      [slices()[0].id, 0, 1],
      [b, 1.5, 2],
      ['copy', 2.5, 3],
    ])
  })

  it('trimPiece moves a piece’s start (its beat follows) or end, within the source', () => {
    const [a, b] = twoPieces()
    const from = structuredClone(slices())
    trimPiece(id, from, b, 'start', 0.5, 't')
    expect(slices()[1]).toMatchObject({ from: 1.5, to: 2, beat: 2.25 })
    trimPiece(id, from, a, 'end', -0.5, 't')
    expect(slices()[0]).toMatchObject({ from: 0, to: 0.5 })
    // longer than the source: stops at its end
    trimPiece(id, structuredClone(slices()), a, 'end', 5, 't')
    expect(slices()[0].to).toBe(2)
    // never shorter than 0.01 s
    trimPiece(id, structuredClone(slices()), a, 'end', -5, 't')
    expect(slices()[0].to).toBeCloseTo(0.01)
  })

  it('moveCut moves the cut between two touching pieces', () => {
    const [a, b] = twoPieces()
    moveCut(id, structuredClone(slices()), a, b, 0.5, 'c')
    expect(slices()).toMatchObject([
      { id: a, from: 0, to: 1.5 },
      { id: b, from: 1.5, to: 2, beat: 2.25 },
    ])
    expect(clip().length).toBe(3)
    // can't push the cut past the end of the right piece
    moveCut(id, structuredClone(slices()), a, b, 5, 'c')
    expect(slices()[1].from).toBeCloseTo(1.99)
  })

  it('deletePieces removes pieces and the clip shrinks', () => {
    const [, b] = twoPieces()
    deletePieces(id, [b])
    expect(slices()).toHaveLength(1)
    expect(clip().length).toBe(1.5)
  })

  it('duplicatePieces places copies right after the originals', () => {
    const [a] = twoPieces()
    const [c] = duplicatePieces(id, [a])
    const copy = slices().find((s) => s.id === c)!
    expect(copy).toMatchObject({ from: 0, to: 1, beat: 1.5, n: 3 })
    expect(duplicatePieces(id, ['nope'])).toEqual([])
  })

  it('copyOf and pastePieces keep spacing relative to the first piece', () => {
    twoPieces()
    const copied = copyOf(lay())
    expect(copied.map((x) => x.rel)).toEqual([0, 1])
    const made = pastePieces(id, copied, 3)
    expect(made).toHaveLength(2)
    expect(slices().slice(2).map((s) => [s.beat, s.n])).toEqual([
      [4.5, 3],
      [6, 4],
    ])
    expect(clip().length).toBeCloseTo(7.5)
  })

  it('setSlices changes the pieces asked for', () => {
    const [a, b] = twoPieces()
    setSlices(id, [b], () => ({ gain: -3, color: '#000' }))
    expect(slices().find((s) => s.id === b)).toMatchObject({ gain: -3, color: '#000' })
    expect(slices().find((s) => s.id === a)!.gain).toBeUndefined()
  })

  it('editing a clip that is not chopped does nothing', () => {
    const before = project()
    expect(cutPieces(id, [1])).toEqual([])
    deletePieces(id, ['x'])
    resetChop(id)
    expect(project()).toBe(before)
  })

  it('a drag of pieces (same key) is one undo step', () => {
    const [, b] = twoPieces()
    st().endGesture()
    const steps = st().past.length
    const from = structuredClone(slices())
    for (const d of [0.25, 0.5, 0.75, 1]) movePieces(id, from, [b], d, 'drag')
    expect(st().past.length).toBe(steps + 1)
    st().undo()
    expect(slices()[1].beat).toBe(1.5)
  })
})

describe('chopEvents', () => {
  it('one event per piece, with the clip fades only on the outer pieces', () => {
    setClipSound([id], { fadeIn: 0.1, fadeOut: 0.2 })
    const [, second] = twoPieces()
    setSlices(id, [second], () => ({ gain: -2 }))
    const ev = chopEvents(project(), arr(), clip(), false)
    expect(ev).toHaveLength(2)
    expect(ev.map((e) => [e.startBeat, e.lengthBeats, e.offset, e.cut.start, e.cut.end])).toEqual([
      [0, 1.5, 0, 1, 2],
      [1.5, 1.5, 0, 2, 3],
    ])
    expect([ev[0].sound.fadeIn, ev[0].sound.fadeOut]).toEqual([0.1, 0])
    expect([ev[1].sound.fadeIn, ev[1].sound.fadeOut]).toEqual([0, 0.2])
  })

  it('skips muted pieces and adds a piece’s own settings', () => {
    const [a, b] = twoPieces()
    setSlices(id, [a], () => ({ mute: true }))
    setSlices(id, [b], () => ({ pitch: 5, gain: -2 }))
    const ev = chopEvents(project(), arr(), clip())
    expect(ev).toHaveLength(1)
    expect(ev[0].sound).toMatchObject({ pitch: 5, gain: -2 })
  })

  it('a trimmed chopped clip skips what is cut off', () => {
    const [, b] = twoPieces()
    setSlices(id, [b], () => ({ gain: -2 }))
    resizeClip(id, 'left', 2.25, structuredClone(clip()), 3, 90, 'l') // trims 1.5 s
    const ev = chopEvents(project(), arr(), clip())
    expect(ev).toHaveLength(1)
    expect(ev[0].startBeat).toBe(2.25)
    expect(ev[0].lengthBeats).toBeCloseTo(0.75)
    expect(ev[0].offset).toBeCloseTo(0.5)
  })

  it('a cut that changes nothing plays as one sound', () => {
    startChop(id)
    const one = chopEvents(project(), arr(), clip())
    cutPieces(id, [0.5, 1, 1.5])
    expect(slices()).toHaveLength(4)
    expect(chopEvents(project(), arr(), clip())).toEqual(one)
    setSlices(id, slices().map((x) => x.id), () => ({ reverse: true }))
    expect(chopEvents(project(), arr(), clip())).toHaveLength(4) // each backwards by itself
  })
  it('a piece that only sounds different overlaps with the one before', () => {
    const [, b] = twoPieces()
    setSlices(id, [b], () => ({ gain: -3 }))
    const [e1, e2] = chopEvents(project(), arr(), clip())
    expect(e1).toMatchObject({ fadeOut: SEAM })
    expect(e1.lengthBeats).toBeCloseTo(1.5 + SEAM * 1.5)
    expect(e1.cut.end).toBeCloseTo(2 + SEAM)
    expect(e2).toMatchObject({ fadeIn: SEAM, startBeat: 1.5 })
    expect(e2).not.toHaveProperty('fadeOut')
  })
  it('a split clip overlaps with its other half, until one of them changes', () => {
    const [b] = splitClips([id], 1.5)
    const of = (x: string) => clipEvents(project(), arr(), arr().clips.find((c) => c.id === x)!)[0]
    expect(of(id)).toMatchObject({ fadeOut: SEAM, lengthBeats: expect.closeTo(1.5 + SEAM * 1.5) })
    expect(of(b)).toMatchObject({ fadeIn: SEAM, startBeat: 1.5, lengthBeats: expect.closeTo(1.5) })
    st().update((p) => void (p.arrangements[0].clips.find((c) => c.id === b)!.start = 2))
    expect(of(id).lengthBeats).toBeCloseTo(1.5)
    expect(of(b)).not.toHaveProperty('fadeIn')
  })

  it('a clip that is not chopped has no chop events', () => {
    expect(chopEvents(project(), arr(), clip())).toEqual([])
  })
})

describe('chop does not touch the pad', () => {
  it('the song’s pads stay the same through every edit', () => {
    const pads = structuredClone(project().songs[0].pads)
    const [a, b] = twoPieces()
    movePieces(id, structuredClone(slices()), [b], 1)
    setSlices(id, [a], (): Partial<ChopSlice> => ({ reverse: true }))
    resetChop(id)
    expect(project().songs[0].pads).toEqual(pads)
  })
})

describe('joining several pieces', () => {
  it('joins all chosen ones, with the first one’s settings and the length they had', () => {
    startChop(id)
    cutPieces(id, [0.5, 1, 1.5])
    const ids = slices().map((x) => x.id)
    setSlices(id, [ids[0]], () => ({ gain: -3 }))
    setPieceLength(id, [ids[1]], () => 1.5) // 0.75 before
    expect(joinPieces(id, ids.slice(0, 3))).toEqual([ids[0]])
    expect(slices()).toHaveLength(2)
    expect(lay()[0]).toMatchObject({ from: 0, to: 1.5, gain: -3 })
    expect(lay()[0].dur).toBeCloseTo(2)
    expect(lay()[1].at).toBeCloseTo(2)
  })
  it('joins pieces that were reversed after cutting', () => {
    const [a, b] = twoPieces()
    setSlices(id, [a, b], () => ({ reverse: true }))
    expect(joinNext(id, a)).toBe(a)
    expect(slices()).toEqual([expect.objectContaining({ from: 0, to: 2, reverse: true })])
  })
  it('leaves pieces alone that are not neighbours in the sound', () => {
    startChop(id)
    cutPieces(id, [0.5, 1])
    const [a, , c] = slices().map((x) => x.id)
    expect(joinPieces(id, [a, c])).toBeNull()
    expect(slices()).toHaveLength(3)
  })
})

describe('effects on pieces', () => {
  const echo = newFx('delay')
  const lofi = newFx('lofi')
  const types = () => slices().map((x) => (x.fx ?? []).map((f) => f.type))

  it('only the piece with an echo gets it, and it rings out over the next one', () => {
    const [a] = twoPieces()
    setPieceFx(id, [a], [], [echo])
    const [e1, e2] = chopEvents(project(), arr(), clip())
    const tail = fxTail([echo], 90)
    expect(tail).toBeGreaterThan(0)
    expect(e1.tail).toBeCloseTo(tail)
    expect(e1.lengthBeats).toBeCloseTo((1 + tail) * 1.5)
    expect(e1.sound.fx).toHaveLength(1)
    expect(e2).not.toHaveProperty('tail')
    expect(e2.sound.fx).toHaveLength(0)
    expect(clip().length).toBeCloseTo(3)
  })
  it('the last piece rings out past the clip, but not when the clip was made shorter', () => {
    const [, b] = twoPieces()
    setPieceFx(id, [b], [], [echo])
    expect(chopEvents(project(), arr(), clip())[1].tail).toBeCloseTo(fxTail([echo], 90))
    expect(chopEvents(project(), arr(), { ...clip(), length: 2.5 })[1]).not.toHaveProperty('tail')
  })
  it('changes go to all chosen pieces; each keeps what only it has', () => {
    const [a, b] = twoPieces()
    setPieceFx(id, [b], [], [lofi])
    setPieceFx(id, [a, b], [], [echo])
    expect(types()).toEqual([['delay'], ['lofi', 'delay']])
    setPieceFx(id, [a, b], [echo], [{ ...echo, on: false }])
    expect(slices().map((x) => x.fx!.at(-1)!.on)).toEqual([false, false])
    setPieceFx(id, [a, b], [echo], [])
    expect(types()).toEqual([[], ['lofi']])
  })
  it('pieces with different effects do not join', () => {
    const [a] = twoPieces()
    expect(canJoin(lay()[0], lay()[1])).toBe(true)
    setPieceFx(id, [a], [], [echo])
    expect(canJoin(lay()[0], lay()[1])).toBe(false)
  })
})

describe('fitting to the beat', () => {
  const at = () => lay().map((l) => [l.at * 1.5, l.dur * 1.5].map((x) => +x.toFixed(4))) // in beats (90 BPM)

  it('finds the closest musical length', () => {
    expect(niceLength(3.7, 4)).toBe(4)
    expect(niceLength(7, 4)).toBe(8)
    expect(niceLength(9, 4)).toBe(8)
    expect(niceLength(1.1, 4)).toBe(1)
    expect(niceLength(7, 3)).toBe(6)
    expect(niceLength(2.8, 3)).toBe(3)
  })
  it('keeps edges in order, also when they are very close', () => {
    const out = fitEdges([0.05, 0.06, 1.1, 3.79, 3.8], 4)
    expect(out[out.length - 1]).toBe(4)
    out.forEach((e, i) => expect(e).toBeGreaterThan(out[i - 1] ?? 0))
  })
  it('3 beats become one bar of 4/4, and stay as they are in 3/4', () => {
    twoPieces()
    setMeter(id, { num: 3, den: 4 })
    fitPieces(id)
    expect(at()).toEqual([[0, 1.5], [1.5, 1.5]])
    expect(slices().every((x) => x.stretch === undefined)).toBe(true)
    setMeter(id, { num: 4, den: 4 })
    fitPieces(id)
    expect(at()).toEqual([[0, 2], [2, 2]])
    expect(clip().length).toBeCloseTo(4)
    const before = at()
    fitPieces(id)
    expect(at()).toEqual(before)
  })
  it('counts in the beats of the song when its tempo is known', () => {
    withSongs([{ ...makeSong('s1', [{ start: 0, end: 8, sound: {} }]), bpm: 120 }], 140) // 16 beats, 18.7 of the project's
    id = addClip('s1', 0, arr().tracks[0].id, 0, 8)
    startChop(id)
    fitPieces(id)
    expect(clip().length).toBeCloseTo(16)
    fitPieces(id)
    expect(clip().length).toBeCloseTo(16)
  })
  it('fits only the chosen piece; the next one moves along', () => {
    const [a, b] = twoPieces() // 1.5 beats each
    fitEach(id, [b])
    expect(at()).toEqual([[0, 1.5], [1.5, 2]])
    fitEach(id, [a])
    expect(at()).toEqual([[0, 2], [2, 2]])
  })
  it('pieces on top of each other push what follows only once', () => {
    const [a] = twoPieces()
    const [copy] = pastePieces(id, copyOf([lay()[0]]), 0)
    setPieceLength(id, [a, copy], () => 2)
    expect(at()).toEqual([[0, 2], [2, 1.5], [0, 2]])
  })
  it('one piece at its own length again fits back onto the beat, also after a tempo change', () => {
    withSongs([{ ...makeSong('s1', [{ start: 0, end: 8, sound: {} }]), bpm: 120 }], 140)
    id = addClip('s1', 0, arr().tracks[0].id, 0, 8)
    startChop(id)
    cutPieces(id, [2, 4])
    fitPieces(id)
    const beatsOf = () => lay().map((l) => +((l.dur * project().bpm) / 60).toFixed(3))
    expect(beatsOf()).toEqual([4, 4, 8])
    setPieceLength(id, [slices()[0].id], () => null)
    fitPieces(id)
    expect(beatsOf()).toEqual([4, 4, 8])
    st().update((p) => void (p.bpm = 97))
    fitPieces(id)
    expect(beatsOf()).toEqual([4, 4, 8])
  })
  it('the events play the stretched sound', () => {
    twoPieces()
    fitPieces(id)
    const evs = chopEvents(project(), arr(), clip())
    expect(evs.map((e) => e.lengthBeats)).toEqual([expect.closeTo(4)]) // the cut changes nothing, so it is one sound
    expect(evs[0].sound.stretch).toBeCloseTo(4 / 3)
  })
  it('a longer piece pushes what comes after it, and goes back', () => {
    const [a] = twoPieces()
    setPieceLength(id, [a], () => 2)
    expect(at()).toEqual([[0, 2], [2, 1.5]])
    setPieceLength(id, [a], () => null)
    expect(at()).toEqual([[0, 1.5], [1.5, 1.5]])
  })
  it('a fitted piece keeps its length when its pitch changes', () => {
    const [a] = twoPieces()
    fitPieces(id)
    setSlices(id, [a], () => ({ pitch: 5 }))
    expect(at()[0]).toEqual([0, 2])
  })
})
