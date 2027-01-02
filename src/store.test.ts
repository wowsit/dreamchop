import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_OPTIONS, getChops, newProject, padForKey, useStore } from './store'
import { addClip, moveClips } from './project/playlist'
import { resolveClip } from './project/sound'
import { addMark, marksOf, nearest } from './project/marks'
import { arr, makeSong, project, resetStore, st, withSongs } from './test/helpers'

const setBpm = (bpm: number, key?: string) => st().update((p) => void (p.bpm = bpm), key)

beforeEach(() => resetStore())

describe('update and undo/redo', () => {
  it('each update is one undo step; undo and redo walk the history', () => {
    setBpm(100)
    setBpm(110)
    setBpm(120)
    expect(st().past.map((p) => p.bpm)).toEqual([90, 100, 110])
    st().undo()
    st().undo()
    expect(project().bpm).toBe(100)
    expect(st().future.map((p) => p.bpm)).toEqual([110, 120])
    st().redo()
    expect(project().bpm).toBe(110)
    st().redo()
    st().redo() // nothing left: no change
    expect(project().bpm).toBe(120)
    expect(st().future).toEqual([])
  })

  it('undo with no history does nothing', () => {
    const before = project()
    st().undo()
    expect(project()).toBe(before)
  })

  it('a new change after undo clears the redo list', () => {
    setBpm(100)
    setBpm(110)
    st().undo()
    setBpm(130)
    expect(st().future).toEqual([])
    st().redo()
    expect(project().bpm).toBe(130)
  })

  it('an update that changes nothing is not an undo step', () => {
    setBpm(100)
    const steps = st().past.length
    st().update(() => {})
    setBpm(100)
    expect(st().past.length).toBe(steps)
  })

  it('a change that does nothing still keeps the redo list', () => {
    setBpm(100)
    st().undo()
    st().update(() => {})
    expect(st().future).toHaveLength(1)
  })

  it('keeps the last 200 steps', () => {
    for (let i = 1; i <= 250; i++) setBpm(90 + i)
    expect(st().past).toHaveLength(200)
    // the oldest 50 are gone: the earliest we can get back to is bpm 140
    expect(st().past[0].bpm).toBe(140)
    for (let i = 0; i < 300; i++) st().undo()
    expect(project().bpm).toBe(140)
    expect(st().future).toHaveLength(200)
    expect(st().past).toEqual([])
  })

  it('undo/redo give back the same project objects (no copies)', () => {
    const p0 = project()
    setBpm(100)
    const p1 = project()
    st().undo()
    expect(project()).toBe(p0)
    st().redo()
    expect(project()).toBe(p1)
  })

  it('projects in the history are frozen (immer), so they can’t be changed by accident', () => {
    setBpm(100)
    setBpm(110)
    expect(Object.isFrozen(st().past[1])).toBe(true)
    expect(Object.isFrozen(project())).toBe(true)
    expect(Object.isFrozen(project().arrangements[0].tracks)).toBe(true)
  })
})

describe('merge keys and endGesture', () => {
  it('several updates with the same key in a row are one undo step', () => {
    for (let i = 1; i <= 10; i++) setBpm(90 + i, 'drag-bpm')
    expect(project().bpm).toBe(100)
    expect(st().past).toHaveLength(1)
    st().undo()
    expect(project().bpm).toBe(90)
    st().redo()
    expect(project().bpm).toBe(100)
  })

  it('a different key, or no key, starts a new step', () => {
    setBpm(100, 'a')
    setBpm(101, 'a')
    setBpm(102, 'b')
    setBpm(103)
    setBpm(104) // no key never merges
    expect(st().past.map((p) => p.bpm)).toEqual([90, 101, 102, 103])
  })

  it('the same key again after another change is a new step', () => {
    setBpm(100, 'a')
    setBpm(101, 'b')
    setBpm(102, 'a')
    expect(st().past).toHaveLength(3)
  })

  it('endGesture ends a run: the same key afterwards is its own step', () => {
    setBpm(100, 'drag')
    setBpm(101, 'drag')
    st().endGesture()
    expect(st().lastKey).toBeNull()
    setBpm(102, 'drag')
    setBpm(103, 'drag')
    expect(st().past.map((p) => p.bpm)).toEqual([90, 101])
    st().undo()
    expect(project().bpm).toBe(101)
  })

  it('undo and redo also end a run', () => {
    setBpm(100, 'drag')
    setBpm(101, 'other')
    st().undo()
    expect(st().lastKey).toBeNull()
    setBpm(105, 'drag')
    expect(st().past.map((p) => p.bpm)).toEqual([90, 100])
  })

  it('an update with the same key that changes nothing keeps the run going', () => {
    setBpm(100, 'drag')
    st().update(() => {}, 'drag')
    setBpm(101, 'drag')
    expect(st().past).toHaveLength(1)
  })

  it('a no-op update with another key does not end the run either', () => {
    setBpm(100, 'drag')
    st().update(() => {}, 'other')
    setBpm(101, 'drag')
    expect(st().past).toHaveLength(1)
    expect(st().lastKey).toBe('drag')
  })
})

describe('what stays out of undo', () => {
  it('selection, playing and other UI state are not part of the history', () => {
    withSongs([makeSong('s1', [{ start: 0, end: 1, sound: {} }])])
    const id = addClip('s1', 0, arr().tracks[0].id, 0, 1)
    const steps = st().past.length
    st().set({ selectedClips: [id], playing: true, playhead: 12, selectedPad: 3, recording: true, kitOpen: true, patternId: 'p' })
    st().setOption({ grid: 0.5 })
    expect(st().past.length).toBe(steps)
    expect(st().past.every((p) => !('selectedClips' in p) && !('playing' in p))).toBe(true)
  })

  it('undo/redo leave playing, playhead and options alone', () => {
    setBpm(100)
    st().set({ playing: true, playhead: 7 })
    st().setOption({ grid: 0.25 })
    st().undo()
    expect(st()).toMatchObject({ playing: true, playhead: 7 })
    expect(st().options.grid).toBe(0.25)
    st().redo()
    expect(st()).toMatchObject({ playing: true, playhead: 7 })
  })

  it('after undo, selected clips that no longer exist are deselected', () => {
    withSongs([makeSong('s1', [{ start: 0, end: 1, sound: {} }])])
    const a = addClip('s1', 0, arr().tracks[0].id, 0, 1)
    const b = addClip('s1', 0, arr().tracks[0].id, 4, 1)
    st().set({ selectedClips: [a, b], editing: { level: 'clip', clipId: b } })
    st().undo()
    expect(st().selectedClips).toEqual([a])
    expect(st().editing).toBeNull()
    // redo brings the clip back but not the selection
    st().redo()
    expect(st().selectedClips).toEqual([a])
  })

  it('after undo, an open song that is gone falls back to the last song', () => {
    withSongs([makeSong('s1')])
    st().update((p) => {
      p.songs.push(makeSong('s2'))
    })
    st().set({ songId: 's2' })
    st().undo()
    expect(st().songId).toBe('s1')
    st().undo() // no history before the first state: stays
    expect(st().songId).toBe('s1')
  })

  it('a pad editor that is open stays open across undo', () => {
    withSongs([makeSong('s1', [{ start: 0, end: 1, sound: {} }])])
    st().update((p) => void (p.songs[0].pads[0]!.sound = { gain: 2 }))
    st().set({ editing: { level: 'cut', pad: 0 } })
    st().undo()
    expect(st().editing).toEqual({ level: 'cut', pad: 0 })
  })

  it('media (audio) is not part of undo', () => {
    const media = { x: { blob: new Blob([]), buffer: {} as AudioBuffer } }
    setBpm(100)
    st().set({ media })
    st().undo()
    expect(st().media).toBe(media)
  })
})

describe('store actions that go through update', () => {
  it('removeSong is undoable and removes its clips', () => {
    withSongs([makeSong('s1', [{ start: 0, end: 1, sound: {} }]), makeSong('s2', [{ start: 0, end: 1, sound: {} }])])
    addClip('s1', 0, arr().tracks[0].id, 0, 1)
    addClip('s2', 0, arr().tracks[0].id, 2, 1)
    st().removeSong('s1')
    expect(project().songs.map((s) => s.id)).toEqual(['s2'])
    expect(arr().clips.map((c) => c.songId)).toEqual(['s2'])
    expect(st().songId).toBe('s2')
    st().undo()
    expect(project().songs).toHaveLength(2)
    expect(arr().clips).toHaveLength(2)
  })

  it('setSection merges per song (a drag of the section is one step) and writes the pads', () => {
    withSongs([makeSong('s1', [], { sectionCuts: [0, 1, 2, 3] })])
    st().setSection({ start: 0, end: 4 })
    st().setSection({ start: 0, end: 5 })
    st().setSection({ start: 0.5, end: 5 })
    expect(st().past).toHaveLength(1)
    const pads = project().songs[0].pads
    expect(pads.slice(0, 4).map((c) => c && [c.start, c.end])).toEqual([
      [1, 2],
      [2, 3],
      [3, 5],
      null,
    ])
  })

  it('setSectionCuts sorts the cuts and keeps each pad’s sound', () => {
    withSongs([makeSong('s1', [{ start: 0, end: 1, sound: { gain: 3 }, name: 'A' }], { section: { start: 0, end: 4 } })])
    st().setSectionCuts([2, 0, 1])
    expect(project().songs[0].sectionCuts).toEqual([0, 1, 2])
    expect(project().songs[0].pads.slice(0, 3)).toEqual([
      { start: 0, end: 1, sound: { gain: 3 }, name: 'A' },
      { start: 1, end: 2, sound: {}, name: undefined },
      { start: 2, end: 4, sound: {}, name: undefined },
    ])
  })

  it('setPad is undoable', () => {
    withSongs([makeSong('s1')])
    st().setPad(3, { start: 1, end: 2, sound: {} })
    expect(project().songs[0].pads[3]).toEqual({ start: 1, end: 2, sound: {} })
    st().undo()
    expect(project().songs[0].pads[3]).toBeNull()
  })

  it('addSong: the first song sets the tempo; it is undoable', () => {
    const media = { blob: new Blob([]), buffer: { duration: 12 } as AudioBuffer }
    const id = st().addSong(media, 'Tune', 123.4, { start: 0, end: 10 })
    expect(project().bpm).toBe(123)
    expect(project().songs[0]).toMatchObject({ id, name: 'Tune', duration: 12, bpm: 123.4, pads: Array(16).fill(null) })
    expect(st().songId).toBe(id)
    expect(st().media[id]).toBe(media)
    st().addSong(media, 'Second', 80, { start: 0, end: 10 })
    expect(project().bpm).toBe(123)
    st().undo()
    st().undo()
    expect(project().songs).toEqual([])
    expect(project().bpm).toBe(90)
  })

  it('a clip drag over many pointer moves is one step', () => {
    withSongs([makeSong('s1', [{ start: 0, end: 1, sound: {} }])])
    const id = addClip('s1', 0, arr().tracks[0].id, 0, 1)
    const base = structuredClone(arr().clips)
    for (let i = 1; i <= 30; i++) moveClips([id], i / 10, 0, base, 'drag-x')
    st().endGesture()
    expect(st().past).toHaveLength(2)
  })
})

describe('small store helpers', () => {
  it('padForKey for both layouts', () => {
    expect(padForKey('numpad', '1')).toBe(0)
    expect(padForKey('numpad', '9')).toBe(8)
    expect(padForKey('numpad', 'q')).toBe(-1)
    expect(padForKey('grid', 'Q')).toBe(4)
    expect(padForKey('grid', 'v')).toBe(15)
    expect(padForKey('grid', '9')).toBe(-1)
  })

  it('getChops: pieces between cut points inside the zone, no tiny ones, at most max', () => {
    expect(getChops([0, 1, 2, 3], { start: 0.5, end: 3.5 }, 16)).toEqual([
      { start: 1, end: 2 },
      { start: 2, end: 3 },
      { start: 3, end: 3.5 },
    ])
    expect(getChops([0, 0.01, 1], { start: 0, end: 2 }, 16)).toEqual([
      { start: 0.01, end: 1 },
      { start: 1, end: 2 },
    ])
    expect(getChops([0, 1, 2, 3], { start: 0, end: 4 }, 2)).toHaveLength(2)
  })

  it('newProject: 90 BPM, one arrangement with 3 tracks and 4/4', () => {
    const p = newProject()
    expect(p).toMatchObject({ version: 3, bpm: 90, songs: [], patterns: [], master: { volume: 0 } })
    expect(p.arrangements).toHaveLength(1)
    expect(p.arrangementId).toBe(p.arrangements[0].id)
    expect(p.arrangements[0].tracks.map((t) => t.name)).toEqual(['Track 1', 'Track 2', 'Track 3'])
    expect(p.arrangements[0].timeSigs).toEqual([{ bar: 0, num: 4, den: 4 }])
    expect(p.kit.pads).toHaveLength(16)
  })

  it('setOption saves options and drops a selected pad the layout no longer has', () => {
    useStore.setState({ options: { ...DEFAULT_OPTIONS, layout: 'grid' }, selectedPad: 12 })
    st().setOption({ layout: 'numpad' })
    expect(st().selectedPad).toBeNull()
    expect(JSON.parse(localStorage.getItem('dreamchop-options')!)).toMatchObject({ layout: 'numpad' })
  })
})

describe('clips and their pad', () => {
  const played = () => resolveClip(project(), arr().clips[0])?.cut
  const begin = () => {
    withSongs([makeSong('s1', [{ start: 1, end: 2, sound: {} }])])
    st().set({ songId: 's1' })
    addClip('s1', 0, arr().tracks[0].id, 0, 1)
  }

  it('a clip keeps its sound when the pad is emptied, and undo brings both back', () => {
    begin()
    st().setPad(0, null)
    expect(played()).toMatchObject({ start: 1, end: 2 })
    st().setPad(0, { start: 5, end: 6, sound: {} })
    expect(played()).toMatchObject({ start: 1, end: 2 })
    st().undo()
    st().undo()
    expect(arr().clips[0].own).toBeUndefined()
    expect(project().songs[0].pads[0]).toMatchObject({ start: 1, end: 2 })
  })

  it('moved edges still reach the clip, another part does not', () => {
    begin()
    st().setPad(0, { start: 1.2, end: 2.5, sound: {} })
    expect(played()).toMatchObject({ start: 1.2, end: 2.5 })
    st().setPad(0, { start: 7, end: 8, sound: {} })
    expect(played()).toMatchObject({ start: 1.2, end: 2.5 })
  })

  it('a deleted song still takes its clips with it', () => {
    begin()
    st().setPad(0, null)
    st().removeSong('s1')
    expect(arr().clips).toHaveLength(0)
  })
})

describe('markers', () => {
  it('are kept in order, once each, and are an undo step', () => {
    withSongs([makeSong('s1', [])])
    addMark('s1', 3)
    addMark('s1', 1)
    addMark('s1', 1.001)
    expect(marksOf(project().songs[0])).toEqual([1, 3])
    st().undo()
    expect(marksOf(project().songs[0])).toEqual([3])
  })
  it('nearest only looks within reach', () => {
    expect(nearest([1, 3], 2.9, 0.2)).toBe(3)
    expect(nearest([1, 3], 2, 0.2)).toBeNull()
  })
})
