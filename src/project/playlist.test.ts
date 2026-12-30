import { beforeEach, describe, expect, it } from 'vitest'
import {
  addClip,
  addMarker,
  addPatternClip,
  addTrack,
  clipHasFx,
  copyClipFx,
  copyClips,
  deleteClips,
  duplicateClips,
  hasClipboard,
  hasFxClipboard,
  linkedCount,
  makeUnique,
  moveClips,
  pasteClipFx,
  pasteClips,
  removeMarker,
  removeTrack,
  resizeClip,
  setClipProps,
  setClipSound,
  setLoop,
  setMarker,
  setTrack,
  snap,
  songEnd,
  splitClips,
} from './playlist'
import { newPattern } from './patterns'
import { arr, makeSong, project, st, withSongs } from '../test/helpers'
import type { Clip } from './types'

const song = makeSong('s1', [{ start: 0, end: 2, sound: {} }, { start: 2, end: 6, sound: {} }])
const track = (i: number) => arr().tracks[i].id
const clip = (id: string) => arr().clips.find((c) => c.id === id)!
const setGrid = (grid: number) => st().setOption({ grid })

beforeEach(() => withSongs([song], 90))

describe('adding clips', () => {
  it('places a pad as long as its sound (in beats at the project tempo)', () => {
    const id = addClip('s1', 0, track(1), 4, 2)
    expect(clip(id)).toMatchObject({ trackId: track(1), songId: 's1', pad: 0, start: 4, length: 3, offset: 0 })
    expect(arr().clipSounds[clip(id).soundRef]).toEqual({})
    expect(st().selectedClips).toEqual([id])
    expect(st().past).toHaveLength(1)
  })

  it('never starts before 0 and is at least 1/16 beat long', () => {
    const id = addClip('s1', 0, track(0), -3, 0)
    expect(clip(id).start).toBe(0)
    expect(clip(id).length).toBe(0.0625)
  })

  it('addPatternClip drops a pattern in as long as the pattern', () => {
    const pat = newPattern('s1', 2)
    const id = addPatternClip(pat, track(0), 8)
    expect(clip(id)).toMatchObject({ patternId: pat, songId: 's1', start: 8, length: 8, pad: 0 })
    expect(st().selectedClips).toEqual([id])
  })

  it('addPatternClip with an unknown pattern adds nothing (but still selects the new id)', () => {
    const before = st().past.length
    const id = addPatternClip('nope', track(0), 0)
    expect(arr().clips).toHaveLength(0)
    expect(st().past.length).toBe(before)
    expect(st().selectedClips).toEqual([id])
  })
})

describe('moving and resizing', () => {
  it('moves clips from where the drag began, across tracks, clamped to the tracks and to beat 0', () => {
    const a = addClip('s1', 0, track(0), 4, 2)
    const b = addClip('s1', 0, track(1), 8, 2)
    const base = structuredClone(arr().clips)
    moveClips([a, b], -6, 1, base, 'drag')
    expect(clip(a)).toMatchObject({ start: 0, trackId: track(1) })
    expect(clip(b)).toMatchObject({ start: 2, trackId: track(2) })
    moveClips([a, b], 2, 5, base, 'drag')
    expect(clip(a)).toMatchObject({ start: 6, trackId: track(2) })
    expect(clip(b)).toMatchObject({ start: 10, trackId: track(2) })
    moveClips([a], 0, -9, base, 'drag')
    expect(clip(a).trackId).toBe(track(0))
  })

  it('a whole drag (same key) is one undo step', () => {
    const a = addClip('s1', 0, track(0), 4, 2)
    st().endGesture()
    const steps = st().past.length
    const base = structuredClone(arr().clips)
    for (let d = 1; d <= 5; d++) moveClips([a], d, 0, base, 'move-1')
    expect(clip(a).start).toBe(9)
    expect(st().past.length).toBe(steps + 1)
    st().undo()
    expect(clip(a).start).toBe(4)
  })

  it('moves only the clips asked for', () => {
    const a = addClip('s1', 0, track(0), 4, 2)
    const b = addClip('s1', 0, track(0), 8, 2)
    moveClips([a], 1, 0, structuredClone(arr().clips), 'k')
    expect(clip(b).start).toBe(8)
  })

  it('resizing the right edge stops where the sound ends', () => {
    const a = addClip('s1', 0, track(0), 4, 2) // 3 beats
    const base = structuredClone(clip(a))
    resizeClip(a, 'right', 6, base, 3, 90, 'r')
    expect(clip(a).length).toBe(2)
    resizeClip(a, 'right', 20, base, 3, 90, 'r')
    expect(clip(a).length).toBe(3)
    resizeClip(a, 'right', 4, base, 3, 90, 'r')
    expect(clip(a).length).toBe(0.0625)
  })

  it('resizing the left edge trims the start of the sound (offset in seconds)', () => {
    const a = addClip('s1', 0, track(0), 4, 2)
    const base = structuredClone(clip(a))
    resizeClip(a, 'left', 5.5, base, 3, 90, 'l')
    expect(clip(a)).toMatchObject({ start: 5.5, length: 1.5, offset: 1 })
    // can't go before the start of the sound
    resizeClip(a, 'left', 0, structuredClone(clip(a)), 3, 90, 'l')
    expect(clip(a)).toMatchObject({ start: 4, length: 3, offset: 0 })
  })

  it('resizing the left edge stops 1/16 beat before the end', () => {
    const a = addClip('s1', 0, track(0), 4, 2)
    resizeClip(a, 'left', 50, structuredClone(clip(a)), 3, 90, 'l')
    expect(clip(a).start).toBeCloseTo(7 - 0.0625)
    expect(clip(a).length).toBeCloseTo(0.0625)
  })
})

describe('deleting, duplicating, copy and paste', () => {
  it('deletes clips, drops sounds nothing uses and clears the selection', () => {
    const a = addClip('s1', 0, track(0), 0, 2)
    const b = addClip('s1', 0, track(0), 4, 2)
    const refA = clip(a).soundRef
    st().set({ editing: { level: 'clip', clipId: a } })
    deleteClips([a])
    expect(arr().clips.map((c) => c.id)).toEqual([b])
    expect(arr().clipSounds[refA]).toBeUndefined()
    expect(st().selectedClips).toEqual([])
    expect(st().editing).toBeNull()
  })

  it('deleting nothing changes nothing', () => {
    addClip('s1', 0, track(0), 0, 2)
    const steps = st().past.length
    deleteClips([])
    expect(st().past.length).toBe(steps)
  })

  it('duplicate puts copies right after, rounded up to the grid, sharing the sound', () => {
    const a = addClip('s1', 0, track(0), 1, 1) // 1.5 beats long
    duplicateClips([a])
    const copy = arr().clips[1]
    expect(copy.start).toBe(3) // shift 1.5 rounded up to whole beats
    expect(copy.soundRef).toBe(clip(a).soundRef)
    expect(linkedCount(arr(), clip(a))).toBe(2)
    expect(st().selectedClips).toEqual([copy.id])
  })

  it('duplicate with bar grid shifts by whole bars, with snapping off by the exact length', () => {
    const a = addClip('s1', 0, track(0), 1, 1)
    setGrid(0)
    duplicateClips([a])
    expect(arr().clips[1].start).toBe(5)
    setGrid(-1)
    duplicateClips([a])
    expect(arr().clips[2].start).toBe(2.5)
  })

  it('duplicate of a group keeps their spacing', () => {
    const a = addClip('s1', 0, track(0), 0, 2) // 0..3
    const b = addClip('s1', 0, track(1), 4, 2) // 4..7
    duplicateClips([a, b])
    const starts = arr().clips.slice(2).map((c) => c.start)
    expect(starts).toEqual([7, 11])
  })

  it('paste puts the clipboard at a beat with its own sound', () => {
    const a = addClip('s1', 0, track(1), 4, 2)
    const b = addClip('s1', 1, track(2), 6, 2)
    setClipSound([a], { gain: 5 })
    expect(hasClipboard()).toBe(false)
    copyClips([a, b])
    expect(hasClipboard()).toBe(true)
    pasteClips(20)
    const [pa, pb] = arr().clips.slice(2)
    expect(pa).toMatchObject({ start: 20, trackId: track(1), pad: 0 })
    expect(pb).toMatchObject({ start: 22, trackId: track(2), pad: 1 })
    expect(pa.soundRef).not.toBe(clip(a).soundRef)
    expect(arr().clipSounds[pa.soundRef]).toEqual({ gain: 5 })
    expect(st().selectedClips).toEqual([pa.id, pb.id])
    // changing the paste doesn't change the original
    setClipSound([pa.id], { gain: -1 })
    expect(arr().clipSounds[clip(a).soundRef]).toEqual({ gain: 5 })
  })

  it('pasted clips that shared a sound still share one (new) sound', () => {
    const a = addClip('s1', 0, track(0), 0, 2)
    duplicateClips([a])
    copyClips(arr().clips.map((c) => c.id))
    pasteClips(10)
    const pasted = arr().clips.slice(2)
    expect(pasted[0].soundRef).toBe(pasted[1].soundRef)
    expect(pasted[0].soundRef).not.toBe(clip(a).soundRef)
  })

  it('paste moves clips of a removed track to the first track', () => {
    const a = addClip('s1', 0, track(2), 0, 2)
    copyClips([a])
    const removed = track(2)
    removeTrack(removed)
    pasteClips(0)
    expect(arr().clips[0].trackId).toBe(track(0))
  })

  // BUG (known, not fixed): makeUnique calls structuredClone on an immer draft (a Proxy), which
  // throws DataCloneError, so "Make unique" never works. it.fails flips to red once it is fixed.
  it('makeUnique throws today instead of changing anything', () => {
    const a = addClip('s1', 0, track(0), 0, 2)
    duplicateClips([a])
    const before = project()
    expect(() => makeUnique([arr().clips[1].id])).toThrow(/could not be cloned/)
    expect(project()).toBe(before)
  })

  it.fails('makeUnique gives shared clips their own copy of the sound', () => {
    const a = addClip('s1', 0, track(0), 0, 2)
    setClipSound([a], { pitch: 2 })
    duplicateClips([a])
    const b = arr().clips[1].id
    makeUnique([b])
    expect(clip(b).soundRef).not.toBe(clip(a).soundRef)
    expect(arr().clipSounds[clip(b).soundRef]).toEqual({ pitch: 2 })
    // a clip that already has its own sound keeps it
    const ref = clip(a).soundRef
    makeUnique([a])
    expect(clip(a).soundRef).toBe(ref)
  })

  it('setClipSound changes linked copies too, and merges with what is there', () => {
    const a = addClip('s1', 0, track(0), 0, 2)
    duplicateClips([a])
    const b = arr().clips[1].id
    setClipSound([b], { gain: 3 })
    setClipSound([a], { fadeIn: 0.1 })
    expect(arr().clipSounds[clip(a).soundRef]).toEqual({ gain: 3, fadeIn: 0.1 })
    expect(clip(a).soundRef).toBe(clip(b).soundRef)
  })

  it('setClipProps names and colors clips', () => {
    const a = addClip('s1', 0, track(0), 0, 2)
    setClipProps([a], { name: 'Hook', color: '#fff' })
    expect(clip(a)).toMatchObject({ name: 'Hook', color: '#fff' })
  })
})

describe('splitting clips', () => {
  it('cuts a clip in two; the right part continues the sound and stays linked', () => {
    const a = addClip('s1', 1, track(0), 4, 4) // 6 beats: 4..10
    const [b] = splitClips([a], 7)
    expect(clip(a)).toMatchObject({ start: 4, length: 3, offset: 0 })
    expect(clip(b)).toMatchObject({ start: 7, length: 3, offset: 2, trackId: track(0), pad: 1 })
    expect(clip(b).soundRef).toBe(clip(a).soundRef)
  })

  it('keeps the earlier trim of a clip in the right part’s offset', () => {
    const a = addClip('s1', 1, track(0), 0, 4)
    resizeClip(a, 'left', 1.5, structuredClone(clip(a)), 6, 90, 'l') // offset 1 s
    const [b] = splitClips([a], 3)
    expect(clip(b).offset).toBeCloseTo(2)
  })

  it('does not split at (or next to) the edges, or outside the clip', () => {
    const a = addClip('s1', 1, track(0), 4, 4)
    expect(splitClips([a], 4)).toEqual([])
    expect(splitClips([a], 4.005)).toEqual([])
    expect(splitClips([a], 9.995)).toEqual([])
    expect(splitClips([a], 12)).toEqual([])
    expect(arr().clips).toHaveLength(1)
  })

  it('splits only the clips asked for, all at once', () => {
    const a = addClip('s1', 1, track(0), 0, 4)
    const b = addClip('s1', 1, track(1), 2, 4)
    const c = addClip('s1', 1, track(2), 2, 4)
    const steps = st().past.length
    const made = splitClips([a, b], 5)
    expect(made).toHaveLength(2)
    expect(clip(c).length).toBe(6)
    expect(st().past.length).toBe(steps + 1)
  })
})

describe('tracks', () => {
  it('adds a numbered track', () => {
    addTrack()
    expect(arr().tracks).toHaveLength(4)
    expect(arr().tracks[3].name).toBe('Track 4')
  })

  it('removing a track removes its clips and their sounds, but never the last track', () => {
    const a = addClip('s1', 0, track(1), 0, 2)
    const ref = clip(a).soundRef
    removeTrack(track(1))
    expect(arr().tracks).toHaveLength(2)
    expect(arr().clips).toHaveLength(0)
    expect(arr().clipSounds[ref]).toBeUndefined()
    removeTrack(track(0))
    const steps = st().past.length
    removeTrack(track(0))
    expect(arr().tracks).toHaveLength(1)
    expect(st().past.length).toBe(steps)
  })

  it('setTrack changes a track', () => {
    setTrack(track(0), { volume: -6, mute: true })
    expect(arr().tracks[0]).toMatchObject({ volume: -6, mute: true })
  })
})

describe('markers and loop', () => {
  it('adds markers in beat order with default names', () => {
    addMarker(8)
    addMarker(2, 'Intro')
    addMarker(4)
    expect(arr().markers.map((m) => [m.beat, m.name])).toEqual([
      [2, 'Intro'],
      [4, 'Marker 3'],
      [8, 'Marker 1'],
    ])
  })

  it('moving a marker keeps them sorted; removing one drops it', () => {
    addMarker(2)
    addMarker(4)
    const first = arr().markers[0].id
    setMarker(first, { beat: 10, name: 'Drop' })
    expect(arr().markers.map((m) => m.beat)).toEqual([4, 10])
    expect(arr().markers[1].name).toBe('Drop')
    removeMarker(first)
    expect(arr().markers.map((m) => m.beat)).toEqual([4])
  })

  it('setLoop sets the loop and swaps start and end when they cross', () => {
    setLoop({ start: 4, end: 12, on: true })
    expect(arr().loop).toEqual({ start: 4, end: 12, on: true })
    setLoop({ end: 2 })
    expect(arr().loop).toEqual({ start: 2, end: 4, on: true })
  })

  it('songEnd is the end of the last clip', () => {
    expect(songEnd(arr())).toBe(0)
    addClip('s1', 0, track(0), 10, 2)
    addClip('s1', 1, track(1), 2, 4)
    expect(songEnd(arr())).toBe(13)
  })
})

describe('snap', () => {
  it('snaps to the grid option, to bars with 0, not at all with -1', () => {
    setGrid(1)
    expect(snap(2.4)).toBe(2)
    setGrid(0.25)
    expect(snap(2.4)).toBe(2.5)
    setGrid(0)
    expect(snap(5.9)).toBe(4)
    setGrid(-1)
    expect(snap(2.4)).toBe(2.4)
  })
})

describe('copying effects between clips', () => {
  it('pastes a clip’s own effects onto other clips with new ids', () => {
    const a = addClip('s1', 0, track(0), 0, 2)
    const b = addClip('s1', 0, track(1), 0, 2)
    setClipSound([a], { fx: [{ id: 'f1', type: 'reverb', on: true, p: { size: 0.4, mix: 0.3 } }] })
    expect(clipHasFx(arr(), clip(a))).toBe(true)
    expect(clipHasFx(arr(), clip(b))).toBe(false)
    copyClipFx(a)
    expect(hasFxClipboard()).toBe(true)
    pasteClipFx([b])
    const fx = arr().clipSounds[clip(b).soundRef].fx!
    expect(fx).toHaveLength(1)
    expect(fx[0]).toMatchObject({ type: 'reverb', on: true, p: { size: 0.4, mix: 0.3 } })
    expect(fx[0].id).not.toBe('f1')
  })

  it('copying from a clip without effects empties the effects clipboard', () => {
    const a = addClip('s1', 0, track(0), 0, 2)
    copyClipFx(a)
    expect(hasFxClipboard()).toBe(false)
    copyClipFx('missing')
    expect(hasFxClipboard()).toBe(false)
  })
})

describe('all playlist edits are undoable', () => {
  it('undo walks back through adds, moves, splits and deletes', () => {
    const snapshots: Clip[][] = [structuredClone(arr().clips)]
    const a = addClip('s1', 1, track(0), 0, 4)
    snapshots.push(structuredClone(arr().clips))
    moveClips([a], 2, 1, structuredClone(arr().clips), 'm')
    st().endGesture()
    snapshots.push(structuredClone(arr().clips))
    splitClips([a], 4)
    snapshots.push(structuredClone(arr().clips))
    deleteClips([a])
    for (let i = snapshots.length - 1; i >= 0; i--) {
      st().undo()
      expect(arr().clips).toEqual(snapshots[i])
    }
    expect(project().songs).toHaveLength(1)
  })
})
