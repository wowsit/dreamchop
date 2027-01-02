import { beforeEach, describe, expect, it } from 'vitest'
import { newFx } from './fxList'
import { cutPieces, fitPieces, movePieces, setSlices, startChop } from './chop'
import { cutFromClip, padFromClip } from './pads'
import { addClip, setClipSound } from './playlist'
import { extendCut } from './hits'
import { arr, makeSong, project, withSongs } from '../test/helpers'

// 60 BPM: one beat is one second. Pad 0 plays 1…3 s, pad 1 plays 4…6 s backwards.
let id: string
const clip = () => arr().clips.find((c) => c.id === id)!
const place = (pad: number) => (id = addClip('s1', pad, arr().tracks[0].id, 0, 2))
beforeEach(() => {
  withSongs([makeSong('s1', [{ start: 1, end: 3, sound: {} }, { start: 4, end: 6, sound: { reverse: true } }])], 60)
  place(0)
})

describe('a clip dropped on a pad', () => {
  it('keeps moved pieces, their own settings and the gaps', () => {
    startChop(id)
    const [second] = cutPieces(id, [1])
    movePieces(id, clip().chop!.slices, [second], 0.5)
    setSlices(id, [second], () => ({ reverse: true, gain: -6 }))
    setClipSound([id], { gain: 3 })
    expect(padFromClip(clip(), 's1', 5)).toBe(true)
    const cut = project().songs[0].pads[5]!
    expect(cut).toMatchObject({ start: 0, end: 2.5, sound: { gain: 3 } })
    expect(cut.joined!.parts).toHaveLength(2)
    expect(cut.joined!.parts[0]).toMatchObject({ from: 1, to: 2, at: 0, len: 1, reverse: false, gain: 0 })
    expect(cut.joined!.parts[1]).toMatchObject({ from: 2, to: 3, at: 1.5, len: 1, reverse: true, gain: -6 })
  })

  it('leaves out muted pieces and what the clip was trimmed by', () => {
    startChop(id)
    const [second] = cutPieces(id, [1])
    movePieces(id, clip().chop!.slices, [second], 0.5)
    setSlices(id, [second], () => ({ mute: true }))
    const c = cutFromClip({ ...clip(), offset: 0.25, length: 1 })!.cut
    expect(c.joined!.length).toBeCloseTo(1)
    expect(c.joined!.parts).toHaveLength(1)
    expect(c.joined!.parts[0]).toMatchObject({ from: 1.25, to: 2, at: 0, len: 0.75 })
  })

  it('a chop that changes nothing stays a plain part of the song', () => {
    startChop(id)
    cutPieces(id, [1])
    const c = cutFromClip(clip())!.cut
    expect(c.joined).toBeUndefined()
    expect(c.start).toBeCloseTo(1)
    expect(c.end).toBeCloseTo(3)
  })

  it('lays a reversed sound out the other way round', () => {
    place(1)
    startChop(id)
    const [second] = cutPieces(id, [1])
    movePieces(id, clip().chop!.slices, [second], 1)
    const { cut } = cutFromClip(clip())!
    // heard: 6…5, a gap of 1 s, 5…4; the pad's own reverse turns the whole layout round
    expect(cut.sound.reverse).toBe(true)
    expect(cut.joined!.parts[0]).toMatchObject({ from: 5, to: 6, at: 2, reverse: false })
    expect(cut.joined!.parts[1]).toMatchObject({ from: 4, to: 5, at: 0, reverse: false })
  })

  it('a pitched piece keeps the length it has in the clip', () => {
    startChop(id)
    const [second] = cutPieces(id, [1])
    setSlices(id, [second], () => ({ pitch: 12 }))
    const p = cutFromClip(clip())!.cut.joined!.parts[1]
    expect(p).toMatchObject({ from: 2, to: 3, pitch: 12, tape: true })
    expect(p.len).toBeCloseTo(0.5)
  })

  it('pieces keep their effects, also in a reversed sound', () => {
    for (const pad of [0, 1]) {
      place(pad)
      startChop(id)
      const [second] = cutPieces(id, [1])
      setSlices(id, [second], () => ({ fx: [newFx('delay')] }))
      const { cut } = cutFromClip(clip())!
      const [a, b] = cut.joined!.parts
      expect([a.at, b.at, a.len, b.len]).toEqual([0, 1, 1, 1].map((x) => expect.closeTo(x)))
      expect(a.fx).toBeUndefined()
      expect(b.fx?.[0].type).toBe('delay')
      expect(cut.joined!.length).toBeGreaterThan(2)
      expect(!!cut.sound.reverse).toBe(false)
      expect(b.reverse).toBe(pad === 1)
    }
  })

  it('a piece fitted to the beat stays fitted', () => {
    startChop(id)
    const c0 = clip().chop!.slices[0]
    setSlices(id, [c0.id], () => ({ stretch: 0.9 })) // 1.8 beats
    fitPieces(id)
    const c = cutFromClip(clip())!.cut
    expect(c.joined).toBeUndefined()
    expect(c.end - c.start).toBeCloseTo(2)
    setSlices(id, [c0.id], () => ({ stretch: 2 }))
    const j = cutFromClip(clip())!.cut.joined!
    expect(j.length).toBeCloseTo(4)
    expect(j.parts[0]).toMatchObject({ from: 1, to: 3, stretch: 2 })
    expect(j.parts[0].len).toBeCloseTo(4)
  })

  it('a pad made of pieces can be chopped or trimmed again', () => {
    startChop(id)
    const [second] = cutPieces(id, [1])
    movePieces(id, clip().chop!.slices, [second], 0.5)
    padFromClip(clip(), 's1', 5)
    const first = project().songs[0].pads[5]!.joined!
    id = addClip('s1', 5, arr().tracks[0].id, 0, 2.5)
    expect(cutFromClip({ ...clip(), length: 1 })!.cut).toMatchObject({ start: 0, end: 1, joined: first })
    startChop(id)
    const [b] = cutPieces(id, [0.5])
    setSlices(id, [b], () => ({ reverse: true }))
    const again = cutFromClip(clip())!.cut.joined!
    expect(again.of).toEqual(first)
    expect(again.parts[1]).toMatchObject({ from: 0.5, to: 1, at: 0.5, reverse: true })
    expect(extendCut({ start: 0, end: 1, joined: first }, 9, project().songs[0]).end).toBe(2.5)
  })

  it('opens in Chop again with its old pieces', () => {
    for (const pad of [0, 1]) {
      place(pad)
      startChop(id)
      const [second] = cutPieces(id, [1])
      movePieces(id, clip().chop!.slices, [second], 0.5)
      padFromClip(clip(), 's1', 5 + pad)
      id = addClip('s1', 5 + pad, arr().tracks[0].id, 0, 2.5)
      startChop(id)
      const got = clip().chop!.slices
      expect(got).toHaveLength(2)
      expect(got[0]).toMatchObject({ from: 0, to: 1, beat: 0 })
      expect(got[1]).toMatchObject({ from: 1.5, to: 2.5, beat: 1.5 })
    }
  })
})
