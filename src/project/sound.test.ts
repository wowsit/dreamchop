import { barsAndBeats, clock } from '../ui/format'
import { describe, expect, it } from 'vitest'
import {
  CUT_OFF,
  cutValue,
  DEFAULT_SOUND,
  barToBeat,
  bankPads,
  beatToBar,
  beatsPerBar,
  beatsToSeconds,
  clipSound,
  combine,
  fxTail,
  lengthFactor,
  resolvePad,
  secondsToBeats,
  snapBeat,
  soundSeconds,
} from './sound'
import { KIT_ID, type Clip, type FxSlot, type TimeSig } from './types'
import { makeProject, makeSong } from '../test/helpers'

const fx = (type: FxSlot['type'], on = true, p: Record<string, number> = {}): FxSlot => ({ id: `${type}-${on}`, type, on, p })
const ts = (...timeSigs: TimeSig[]) => ({ timeSigs })

describe('combine (song → pad → clip sound levels)', () => {
  it('with no levels gives the default sound', () => {
    expect(combine()).toEqual(DEFAULT_SOUND)
    expect(combine(undefined, {}, undefined)).toEqual(DEFAULT_SOUND)
  })

  it('adds gain, pitch and formant across levels', () => {
    const s = combine({ gain: -3, pitch: 2, formant: 1 }, { gain: 1, pitch: -5 }, { gain: 0.5, formant: 2 })
    expect(s.gain).toBe(-1.5)
    expect(s.pitch).toBe(-3)
    expect(s.formant).toBe(3)
  })

  it('adds pan and clamps it to -1…1 at every level', () => {
    expect(combine({ pan: 0.4 }, { pan: 0.3 }).pan).toBeCloseTo(0.7)
    expect(combine({ pan: 0.8 }, { pan: 0.8 }).pan).toBe(1)
    // clamped after each level, so the order matters
    expect(combine({ pan: 0.8 }, { pan: 0.8 }, { pan: -0.5 }).pan).toBe(0.5)
    expect(combine({ pan: -2 }).pan).toBe(-1)
  })

  it('multiplies stretch', () => {
    expect(combine({ stretch: 2 }, { stretch: 1.5 }, { stretch: 0.5 }).stretch).toBe(1.5)
  })

  it('flips reverse for each level that sets it', () => {
    expect(combine({ reverse: true }).reverse).toBe(true)
    expect(combine({ reverse: true }, { reverse: true }).reverse).toBe(false)
    expect(combine({ reverse: true }, { reverse: false }).reverse).toBe(true)
    expect(combine({ reverse: true }, { reverse: true }, { reverse: true }).reverse).toBe(true)
  })

  it('lets the last level win for repitch, fades, mode and matchTempo', () => {
    const s = combine(
      { repitch: false, fadeIn: 1, fadeOut: 2, mode: 'gate', matchTempo: true },
      { fadeIn: 0.5 },
      { repitch: true, fadeOut: 0, mode: 'oneshot' },
    )
    expect(s).toMatchObject({ repitch: true, fadeIn: 0.5, fadeOut: 0, mode: 'oneshot', matchTempo: true })
  })

  it('keeps the highest low cut and the lowest high cut; 0 means off', () => {
    expect(combine({ lowCut: 200 }, { lowCut: 80 }).lowCut).toBe(200)
    expect(combine({ lowCut: 80 }, { lowCut: 200 }).lowCut).toBe(200)
    expect(combine({ highCut: 5000 }, { highCut: 8000 }).highCut).toBe(5000)
    expect(combine({ highCut: 0 }, { highCut: 8000 }).highCut).toBe(8000)
    // 0 at a lower level means "this level adds no cut" (what sliders and reset store), so the
    // cut from above stays: projects saved before CUT_OFF keep sounding the same
    expect(combine({ lowCut: 200 }, { lowCut: 0 }).lowCut).toBe(200)
    expect(combine({ highCut: 5000 }, { highCut: 0 }).highCut).toBe(5000)
  })

  it('a lower level can switch off a cut set higher up with CUT_OFF', () => {
    expect(CUT_OFF).toBeLessThan(0)
    expect(combine({ lowCut: 200 }, { lowCut: CUT_OFF })).toMatchObject({ lowCut: 0 })
    expect(combine({ highCut: 5000 }, { highCut: CUT_OFF })).toMatchObject({ highCut: 0 })
    // song → pad (off) → clip: the clip can set a cut again, and isn't held to the song's
    expect(combine({ lowCut: 200 }, { lowCut: CUT_OFF }, { lowCut: 80 }).lowCut).toBe(80)
    expect(combine({ highCut: 5000 }, { highCut: CUT_OFF }, { highCut: 8000 }).highCut).toBe(8000)
    // off at the song level, then a pad cut: the pad's cut plays
    expect(combine({ lowCut: CUT_OFF }, { lowCut: 120 }).lowCut).toBe(120)
    // only the cut that was switched off changes
    expect(combine({ lowCut: 200, highCut: 5000 }, { lowCut: CUT_OFF })).toMatchObject({ lowCut: 0, highCut: 5000 })
    // the result is never negative (renderers read > 0 as "on")
    expect(combine({ lowCut: CUT_OFF, highCut: CUT_OFF })).toMatchObject({ lowCut: 0, highCut: 0 })
  })

  it('cutValue stores what makes exactly that cut play, whatever the levels above do', () => {
    for (const above of [0, 200, 5000])
      for (const hz of [0, 20, 200, 1000, 20000]) {
        expect(combine({ lowCut: above }, { lowCut: cutValue(hz, above) }).lowCut).toBe(hz)
        expect(combine({ highCut: above }, { highCut: cutValue(hz, above) }).highCut).toBe(hz)
      }
    // without a cut above, values stay plain, as they always were
    expect(cutValue(300, 0)).toBe(300)
    expect(cutValue(0, 0)).toBe(0)
  })

  it('appends each level’s effects in order and drops the ones that are off', () => {
    const s = combine({ fx: [fx('eq'), fx('reverb', false)] }, { fx: [fx('delay')] }, { fx: [fx('chorus')] })
    expect(s.fx.map((f) => f.type)).toEqual(['eq', 'delay', 'chorus'])
  })

  it('does not change its inputs or the defaults', () => {
    const a = { gain: 2, fx: [fx('eq')] }
    const before = structuredClone(a)
    combine(a, { gain: 1, fx: [fx('delay')] })
    expect(a).toEqual(before)
    expect(DEFAULT_SOUND.fx).toEqual([])
    expect(DEFAULT_SOUND.gain).toBe(0)
  })
})

describe('pad and clip sounds', () => {
  const song = makeSong('s1', [{ start: 1, end: 2, sound: { gain: -2, pitch: 3 } }], { sound: { gain: 1 } })
  const other = makeSong('s2', [{ start: 4, end: 6, sound: { pan: 0.5 } }])

  it('resolvePad finds a song pad, or null', () => {
    const p = makeProject([song])
    const r = resolvePad(p, 's1', 0)!
    expect(r.song.id).toBe('s1')
    expect(r.cut).toBe(song.pads[0])
    expect(r.patches).toEqual([song.sound, song.pads[0]!.sound])
    expect(resolvePad(p, 's1', 1)).toBeNull()
    expect(resolvePad(p, 'nope', 0)).toBeNull()
  })

  it('resolvePad follows linked Kit pads to the song pad', () => {
    const p = makeProject([song, other])
    p.kit.pads[0] = { songId: 's2', pad: 0, linked: true }
    const r = resolvePad(p, KIT_ID, 0)!
    expect(r.song.id).toBe('s2')
    expect(r.cut).toBe(other.pads[0])
  })

  it('resolvePad uses an unlinked Kit pad’s own cut', () => {
    const p = makeProject([song])
    const own = { start: 9, end: 10, sound: { gain: 4 } }
    p.kit.pads[1] = { songId: 's1', pad: 0, linked: false, cut: own }
    const r = resolvePad(p, KIT_ID, 1)!
    expect(r.cut).toBe(own)
    expect(r.patches).toEqual([song.sound, own.sound])
    // unlinked without a cut, a missing song, or an empty slot: nothing
    p.kit.pads[2] = { songId: 's1', pad: 0, linked: false }
    p.kit.pads[3] = { songId: 'gone', pad: 0, linked: true }
    expect(resolvePad(p, KIT_ID, 2)).toBeNull()
    expect(resolvePad(p, KIT_ID, 3)).toBeNull()
    expect(resolvePad(p, KIT_ID, 4)).toBeNull()
  })

  it('bankPads resolves every pad of a bank', () => {
    const p = makeProject([song])
    p.kit.pads[0] = { songId: 's1', pad: 0, linked: true }
    expect(bankPads(p, 's1')).toHaveLength(16)
    expect(bankPads(p, 's1').filter(Boolean)).toHaveLength(1)
    expect(bankPads(p, KIT_ID)[0]?.song.id).toBe('s1')
    expect(bankPads(p, 'missing')).toEqual([])
  })

  it('clipSound adds the clip level on top of the pad', () => {
    const p = makeProject([song])
    const a = p.arrangements[0]
    a.clipSounds.r1 = { gain: 3, reverse: true }
    const clip: Clip = { id: 'c', trackId: a.tracks[0].id, songId: 's1', pad: 0, start: 0, length: 1, offset: 0, soundRef: 'r1' }
    expect(clipSound(p, a, clip)).toMatchObject({ gain: 2, pitch: 3, reverse: true })
    // a pattern block only uses its own clip level
    expect(clipSound(p, a, { ...clip, patternId: 'pat' })).toMatchObject({ gain: 3, pitch: 0, reverse: true })
    // a clip whose pad is gone: just the clip level
    expect(clipSound(p, a, { ...clip, pad: 7 })).toMatchObject({ gain: 3, pitch: 0 })
  })
})

describe('length of a sound', () => {
  it('lengthFactor: stretch × tempo match × tape pitch', () => {
    expect(lengthFactor(DEFAULT_SOUND, null, 90)).toBe(1)
    expect(lengthFactor({ ...DEFAULT_SOUND, stretch: 2 }, null, 90)).toBe(2)
    // an octave up in tape style plays twice as fast
    expect(lengthFactor({ ...DEFAULT_SOUND, pitch: 12 }, null, 90)).toBeCloseTo(0.5)
    expect(lengthFactor({ ...DEFAULT_SOUND, pitch: 12, repitch: false }, null, 90)).toBe(1)
    // a 120 BPM song matched to 90 gets longer
    expect(lengthFactor({ ...DEFAULT_SOUND, matchTempo: true }, 120, 90)).toBeCloseTo(4 / 3)
    expect(lengthFactor({ ...DEFAULT_SOUND, matchTempo: true }, null, 90)).toBe(1)
  })

  it('fxTail adds reverb, room and echo tails (capped at 10 s), only for effects that are on', () => {
    expect(fxTail(undefined, 90)).toBe(0)
    expect(fxTail([fx('reverb', true, { size: 0.5 })], 90)).toBeCloseTo(3.6)
    expect(fxTail([fx('reverb', false, { size: 0.5 })], 90)).toBe(0)
    expect(fxTail([fx('room', true, { size: 1 })], 90)).toBeCloseTo(0.5)
    // echo without feedback: one repeat of the note length (1 beat at 60 BPM = 1 s)
    expect(fxTail([fx('delay', true, { time: 1, feedback: 0 })], 60)).toBeCloseTo(1)
    // echo tails stop at 8 s, all tails at 10 s
    expect(fxTail([fx('delay', true, { time: 2, feedback: 0.9 })], 60)).toBe(8)
    expect(fxTail([fx('reverb', true, { size: 2 }), fx('reverb', true, { size: 2 })], 90)).toBe(10)
    expect(fxTail([fx('eq', true, {})], 90)).toBe(0)
  })

  it('soundSeconds = cut length × length factor + tail', () => {
    expect(soundSeconds(2, { ...DEFAULT_SOUND, stretch: 1.5 }, null, 90)).toBe(3)
    expect(soundSeconds(2, { ...DEFAULT_SOUND, fx: [fx('room', true, { size: 1 })] }, null, 90)).toBeCloseTo(2.5)
  })

  it('converts beats and seconds', () => {
    expect(beatsToSeconds(4, 120)).toBe(2)
    expect(secondsToBeats(2, 90)).toBe(3)
  })
})

describe('lengths and times as text', () => {
  it('bars with the beats left over', () => {
    expect([20, 17.5, 3, 4, 19.999].map((n) => barsAndBeats(n))).toEqual(['5 bars', '4 bars + 1.5 beats', '3 beats', '1 bar', '5 bars'])
    expect(barsAndBeats(7, 3)).toBe('2 bars + 1 beat')
  })
  it('places on a ruler in seconds', () => {
    expect([clock(0), clock(0.5, 0.5), clock(12, 2), clock(65, 5), clock(60.5, 0.5)]).toEqual(['0', '0.5', '12', '1:05', '1:00.5'])
  })
})

describe('bars, beats and time signatures', () => {
  it('beatsPerBar counts quarter notes', () => {
    expect(beatsPerBar({ bar: 0, num: 4, den: 4 })).toBe(4)
    expect(beatsPerBar({ bar: 0, num: 3, den: 4 })).toBe(3)
    expect(beatsPerBar({ bar: 0, num: 6, den: 8 })).toBe(3)
    expect(beatsPerBar({ bar: 0, num: 7, den: 8 })).toBe(3.5)
  })

  it('in plain 4/4', () => {
    const a = ts({ bar: 0, num: 4, den: 4 })
    expect(beatToBar(a, 0)).toEqual({ bar: 0, sig: { bar: 0, num: 4, den: 4 } })
    expect(beatToBar(a, 6).bar).toBe(1.5)
    expect(barToBeat(a, 3)).toBe(12)
  })

  it('assumes 4/4 from bar 0 when there is no time signature there', () => {
    expect(beatToBar(ts(), 8).bar).toBe(2)
    expect(barToBeat(ts(), 2)).toBe(8)
    // 3/4 from bar 2, 4/4 before it
    const a = ts({ bar: 2, num: 3, den: 4 })
    expect(barToBeat(a, 3)).toBe(11)
    expect(beatToBar(a, 11).bar).toBe(3)
  })

  it('across a time signature change', () => {
    const a = ts({ bar: 0, num: 4, den: 4 }, { bar: 2, num: 3, den: 4 }, { bar: 4, num: 6, den: 8 })
    expect(barToBeat(a, 2)).toBe(8)
    expect(barToBeat(a, 3)).toBe(11)
    expect(barToBeat(a, 4)).toBe(14)
    expect(barToBeat(a, 5)).toBe(17)
    expect(beatToBar(a, 7.9).sig.num).toBe(4)
    expect(beatToBar(a, 8)).toEqual({ bar: 2, sig: { bar: 2, num: 3, den: 4 } })
    expect(beatToBar(a, 9.5).bar).toBe(2.5)
    expect(beatToBar(a, 15.5)).toEqual({ bar: 4.5, sig: { bar: 4, num: 6, den: 8 } })
  })

  it('sorts time signatures given out of order', () => {
    const a = ts({ bar: 2, num: 3, den: 4 }, { bar: 0, num: 4, den: 4 })
    expect(barToBeat(a, 3)).toBe(11)
    expect(beatToBar(a, 11).bar).toBe(3)
  })

  it('barToBeat and beatToBar undo each other', () => {
    const a = ts({ bar: 0, num: 4, den: 4 }, { bar: 1, num: 7, den: 8 }, { bar: 3, num: 5, den: 4 })
    for (const bar of [0, 0.5, 1, 1.25, 2, 3, 3.5, 10]) expect(beatToBar(a, barToBeat(a, bar)).bar).toBeCloseTo(bar)
  })

  it('snapBeat: to a beat grid, or to whole bars with grid 0', () => {
    const a = ts({ bar: 0, num: 4, den: 4 }, { bar: 2, num: 3, den: 4 })
    expect(snapBeat(a, 1.3, 0.5)).toBe(1.5)
    expect(snapBeat(a, 1.2, 0.25)).toBe(1.25)
    expect(snapBeat(a, 5.9, 0)).toBe(4)
    expect(snapBeat(a, 6.1, 0)).toBe(8)
    // in 3/4 the bars are 3 beats apart
    expect(snapBeat(a, 10, 0)).toBe(11)
    expect(snapBeat(a, 9.4, 0)).toBe(8)
  })
})
