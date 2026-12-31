import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// IndexedDB doesn't exist in Node: idb-keyval becomes a Map. Values are structured-cloned on the
// way in and out, like IndexedDB does (so nothing is shared by reference).
const db = vi.hoisted(() => new Map<string, unknown>())
vi.mock('idb-keyval', () => ({
  get: vi.fn(async (k: string) => (db.has(k) ? structuredClone(db.get(k)) : undefined)),
  set: vi.fn(async (k: string, v: unknown) => void db.set(k, structuredClone(v))),
  del: vi.fn(async (k: string) => void db.delete(k)),
  clear: vi.fn(async () => db.clear()),
}))
// Web Audio: a stand-in buffer (duration = blob size); blobs starting with "BAD" can't be read.
vi.mock('../audio/load', () => ({
  decode: vi.fn(async (b: Blob) => {
    if ((await b.text()).startsWith('BAD')) throw new Error('unreadable')
    return { duration: b.size } as unknown as AudioBuffer
  }),
}))
// Key detection needs real audio: every song is "C major".
vi.mock('../audio/key', () => ({ detectKey: vi.fn(() => 'C major') }))

import { storage } from '../platform/storage'
import { restore, startAutosave } from './persist'
import { detectKey } from '../audio/key'
import { useStore, type Media, type Project } from '../store'
import { makeProject, makeSong, project, resetStore, richProject, st } from '../test/helpers'

const media = (text: string): Media => ({ blob: new Blob([text]), buffer: { duration: text.length } as AudioBuffer })
const PROJECT = 'dreamchop-project-v3'
const AUDIO = (id: string) => `dreamchop-audio-${id}`

// Fake timers everywhere, so an autosave timer from one test never fires in another.
beforeEach(() => {
  vi.useFakeTimers()
  db.clear()
  resetStore()
  vi.mocked(detectKey).mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('storage layer', () => {
  it('saves and loads the project, and audio per song', async () => {
    const p = richProject()
    expect(await storage.loadProject()).toBeNull()
    await storage.saveProject(p)
    expect(db.has(PROJECT)).toBe(true)
    expect(await storage.loadProject()).toEqual(p)
    await storage.saveAudio('s1', new Blob(['abc']))
    expect(await (await storage.loadAudio('s1'))!.text()).toBe('abc')
    expect(await storage.loadAudio('nope')).toBeNull()
    await storage.deleteAudio('s1')
    expect(await storage.loadAudio('s1')).toBeNull()
  })

  it('clearAll deletes everything; legacy data can be cleared', async () => {
    db.set('dreamchop-project-v2', { name: 'old' })
    expect(await storage.loadLegacy()).toEqual({ name: 'old' })
    await storage.clearLegacy()
    expect(await storage.loadLegacy()).toBeUndefined()
    await storage.saveProject(makeProject())
    await storage.clearAll()
    expect(db.size).toBe(0)
  })
})

describe('restore', () => {
  it('brings back the saved project and its audio, with no history', async () => {
    const p = richProject()
    await storage.saveProject(p)
    await storage.saveAudio('s1', new Blob(['one']))
    await storage.saveAudio('kit1', new Blob(['kit']))
    st().update((x) => void (x.bpm = 50))
    await restore()
    expect(project()).toEqual(p)
    expect(Object.keys(st().media).sort()).toEqual(['kit1', 's1'])
    expect(await st().media.s1.blob.text()).toBe('one')
    expect(st()).toMatchObject({ songId: 's1', past: [], future: [], busy: null })
  })

  it('with nothing saved leaves the new project alone', async () => {
    const before = project()
    await restore()
    expect(project()).toBe(before)
    expect(st().busy).toBeNull()
  })

  it('a song whose audio can’t be read stays, without sound', async () => {
    await storage.saveProject(richProject())
    await storage.saveAudio('s1', new Blob(['BAD']))
    await storage.saveAudio('s2', new Blob(['fine']))
    await restore()
    expect(project().songs).toHaveLength(3)
    expect(Object.keys(st().media)).toEqual(['s2'])
  })

  it('fills in what older projects miss: Kit, takes and a plain master', async () => {
    const old = { ...makeProject([]), kit: undefined, patterns: undefined, master: { volume: -4, room: 0.3, tape: 0.2, glue: 1 } } as unknown as Project
    await storage.saveProject(old)
    await restore()
    expect(project().kit).toEqual({ pads: Array(16).fill(null) })
    expect(project().patterns).toEqual([])
    expect(project().master).toEqual({ volume: -4 })
  })

  it('arrangements missing time signatures, markers or loop get the defaults (same as opening a file)', async () => {
    const p = makeProject([]) as unknown as { arrangements: Record<string, unknown>[] }
    delete p.arrangements[0].timeSigs
    delete p.arrangements[0].markers
    delete p.arrangements[0].loop
    await storage.saveProject(p as unknown as Project)
    await restore()
    expect(project().arrangements[0]).toMatchObject({ timeSigs: [{ bar: 0, num: 4, den: 4 }], markers: [], loop: { start: 0, end: 16, on: false } })
  })

  it('a project without a master gets volume 0', async () => {
    await storage.saveProject({ ...makeProject([]), master: undefined } as unknown as Project)
    await restore()
    expect(project().master).toEqual({ volume: 0 })
  })

  it('groups stems split before stems were grouped, by their names', async () => {
    const p = makeProject([
      makeSong('a', [], { name: 'Band - Song' }),
      makeSong('b', [], { name: 'Band - Song (drums)' }),
      makeSong('c', [], { name: 'Band - Song (melody & rest)' }),
      makeSong('d', [], { name: 'Lonely (vocals)' }),
    ])
    await storage.saveProject(p)
    await restore()
    const [a, b, c, d] = project().songs
    expect(a.stemOf).toBeUndefined()
    expect(b).toMatchObject({ stemOf: 'a', stem: 'drums', name: 'Band (drums)' })
    expect(c).toMatchObject({ stemOf: 'a', stem: 'other', name: 'Band (melody & rest)' })
    expect(d.stemOf).toBeUndefined() // no parent song
  })

  it('finds the key of songs from before key detection (not drum kits, not songs without audio)', async () => {
    await storage.saveProject(
      makeProject([makeSong('a', [], { key: null }), makeSong('b', [], { key: 'E minor' }), makeSong('k', [], { key: null, drums: [] }), makeSong('n', [], { key: null })]),
    )
    for (const id of ['a', 'b', 'k']) await storage.saveAudio(id, new Blob([id]))
    await restore()
    expect(project().songs.map((s) => s.key)).toEqual(['C major', 'E minor', null, null])
    expect(detectKey).toHaveBeenCalledTimes(1)
    // filling in the key is not an undo step
    expect(st().past).toEqual([])
  })

  it('moves the old single-song format over once', async () => {
    db.set('dreamchop-project-v2', {
      name: 'Old song',
      blob: new Blob(['old audio bytes']),
      zone: { start: 1, end: 5 },
      cuts: [1, 2, 3],
      picks: [{ start: 1, end: 2 }, null, { start: 3, end: 4 }],
      pads: [{ pitch: 2, reverse: true, volume: -3 }, { pitch: 0, reverse: false, volume: 0 }, { pitch: 0, reverse: false, volume: 0 }],
      bpm: 88,
    })
    await restore()
    const p = project()
    expect(p.bpm).toBe(88)
    expect(p.songs).toHaveLength(1)
    expect(p.songs[0]).toMatchObject({ id: 'song-1', name: 'Old song', duration: 15, bpm: 88, section: { start: 1, end: 5 }, sectionCuts: [1, 2, 3] })
    expect(p.songs[0].pads.slice(0, 3)).toEqual([{ start: 1, end: 2, sound: { pitch: 2, reverse: true, gain: -3 } }, null, { start: 3, end: 4, sound: {} }])
    expect(db.has('dreamchop-project-v2')).toBe(false)
    expect(await (db.get(AUDIO('song-1')) as Blob).text()).toBe('old audio bytes')
    // what was saved during the move (the key is found afterwards)
    expect(db.get(PROJECT)).toEqual({ ...p, songs: [{ ...p.songs[0], key: null }] })
    expect(p.songs[0].key).toBe('C major')
    expect(await st().media['song-1'].blob.text()).toBe('old audio bytes')
  })
})

describe('autosave', () => {
  // BroadcastChannel exists in Node, but the other-tab guard isn't tested here (it needs two tabs).
  beforeEach(() => {
    vi.stubGlobal('BroadcastChannel', undefined)
  })

  // startAutosave subscribes to the store for good, so it is started once for all tests below.
  let started = false
  const start = () => {
    if (!started) startAutosave()
    started = true
  }

  it('saves the project 600 ms after the last change, once', async () => {
    start()
    vi.runOnlyPendingTimers() // the save of the reset in beforeEach
    const set = vi.spyOn(storage, 'saveProject')
    set.mockClear()
    st().update((p) => void (p.bpm = 100))
    vi.advanceTimersByTime(300)
    st().update((p) => void (p.bpm = 101))
    vi.advanceTimersByTime(599)
    expect(set).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(set).toHaveBeenCalledTimes(1)
    await vi.runAllTimersAsync()
    expect((db.get(PROJECT) as Project).bpm).toBe(101)
    set.mockRestore()
  })

  it('UI-only changes are not saved', () => {
    start()
    vi.runOnlyPendingTimers() // the save of the reset in beforeEach
    const set = vi.spyOn(storage, 'saveProject')
    set.mockClear()
    st().set({ playhead: 5, selectedClips: ['x'], playing: true })
    vi.advanceTimersByTime(1000)
    expect(set).not.toHaveBeenCalled()
    set.mockRestore()
  })

  it('saves new songs’ audio and deletes removed songs’ audio', async () => {
    start()
    const m = media('fresh audio')
    st().addSong(m, 'New', null, { start: 0, end: 1 })
    const id = st().songId!
    await vi.runAllTimersAsync()
    expect(db.get(AUDIO(id))).toBeInstanceOf(Blob)
    st().removeSong(id)
    await vi.runAllTimersAsync()
    expect(db.has(AUDIO(id))).toBe(false)
  })

  it('save then restore gives the same project back', async () => {
    start()
    const p = richProject()
    useStore.setState({ project: p })
    await vi.runAllTimersAsync()
    resetStore()
    await restore()
    expect(project()).toEqual(p)
  })
})

describe('saving never loses anything', () => {
  it('deleting a song and undoing it stores its audio again', async () => {
    useStore.setState({ project: makeProject(), media: {} })
    startAutosave()
    st().set({ media: { x1: media('sound') } })
    st().update((p) => void p.songs.push(makeSong('x1')))
    await vi.advanceTimersByTimeAsync(700)
    expect(db.has(AUDIO('x1'))).toBe(true)
    st().removeSong('x1')
    await vi.advanceTimersByTimeAsync(700)
    expect(db.has(AUDIO('x1'))).toBe(false)
    st().undo()
    await vi.advanceTimersByTimeAsync(700)
    expect(project().songs.map((s) => s.id)).toContain('x1')
    expect(db.has(AUDIO('x1'))).toBe(true)
  })
})
