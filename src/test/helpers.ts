import { emptyPads, newArrangement, newProject, useStore, DEFAULT_OPTIONS, type Arrangement, type Cut, type Id, type Project, type Song } from '../store'

/** The store as it was when first created: tests start from here. */
const initial = useStore.getState()

/** Fresh store: new empty project, empty history, default options, nothing selected. */
export function resetStore(project: Project = newProject()) {
  useStore.setState({ ...initial, project, options: { ...DEFAULT_OPTIONS }, past: [], future: [], lastKey: null }, true)
}

export const st = () => useStore.getState()
export const project = () => useStore.getState().project
export const arr = (): Arrangement => {
  const p = project()
  return p.arrangements.find((a) => a.id === p.arrangementId) ?? p.arrangements[0]
}

/** A plain song (no audio). `pads` fills the first pad slots in order. */
export function makeSong(id: Id, pads: (Cut | null)[] = [], extra: Partial<Song> = {}): Song {
  const all = emptyPads()
  pads.forEach((c, i) => (all[i] = c))
  return { id, name: `Song ${id}`, duration: 30, bpm: null, key: null, color: '#AC97E8', sound: {}, pads: all, section: { start: 0, end: 10 }, sectionCuts: [], ...extra }
}

/** A project with the given songs, at a tempo. */
export function makeProject(songs: Song[] = [], bpm = 90): Project {
  const p = newProject()
  p.bpm = bpm
  p.songs = songs
  return p
}

/** Put the store in a state with these songs (and the first one open). */
export function withSongs(songs: Song[], bpm = 90) {
  resetStore(makeProject(songs, bpm))
  useStore.setState({ songId: songs[0]?.id ?? null })
}

/**
 * A project that uses most of the format: songs (one with a stem, one drum kit), pads with sound
 * levels and effects, a linked and an unlinked Kit pad, a take with a step sequence, clips (one
 * chopped, one a take block, two sharing a sound), markers, loop, time signatures, track effects,
 * automation, two arrangements and a master volume.
 */
export function richProject(): Project {
  const p = makeProject(
    [
      makeSong('s1', [{ start: 0, end: 2, name: 'Intro', sound: { gain: -2, pitch: 3, fx: [{ id: 'f1', type: 'reverb', on: true, p: { size: 0.4, mix: 0.35 } }] } }, { start: 2, end: 4, sound: { reverse: true } }], {
        name: 'Artist - Tune',
        bpm: 92.5,
        key: 'A minor',
        sound: { stretch: 1.5, matchTempo: true },
        sectionCuts: [0, 2, 4],
      }),
      makeSong('s2', [{ start: 1, end: 1.5, sound: {} }], { name: 'Artist - Tune (drums)', stemOf: 's1', stem: 'drums' }),
      makeSong('kit1', [{ start: 0, end: 0.4, sound: {} }], { name: 'My kit', drums: [{ kind: 'kick', p: { tone: 0.5 } }, null], sounds: [{ name: 'Kick', start: 0, end: 0.4, group: 'Kicks' }] }),
    ],
    96,
  )
  p.master = { volume: -3 }
  p.kit.pads[0] = { songId: 's1', pad: 0, linked: true }
  p.kit.pads[1] = { songId: 's2', pad: 0, linked: false, cut: { start: 1, end: 1.4, sound: { gain: 2 } } }
  p.patterns.push({
    id: 'pat1',
    name: 'Beat 1',
    color: '#C6B5F3',
    bank: 'kit1',
    length: 4,
    hits: [
      { id: 'h1', pad: 0, beat: 0 },
      { id: 'h2', pad: 0, beat: 2, length: 0.5, gain: -3, pitch: 2, trim: 0.01, fadeIn: 0.002, fadeOut: 0.008, ext: 0.1 },
    ],
    seq: { res: 4, bars: 1, swing: 0.2, human: 0, rows: [{ pad: 0, steps: [{ v: 1 }, null, { v: 0.5, r: 2, n: -3 }, null] }], style: 'Boom bap', hidden: [3] },
  })
  const a = p.arrangements[0]
  const [t1, t2, t3] = a.tracks
  t1.fx.eq.low = 3
  t1.fx.sidechain = { from: t2.id, amount: 0.5 }
  t1.automation.push({ param: 'volume', shown: true, points: [{ beat: 0, value: 0 }, { beat: 8, value: -6 }] })
  t3.mute = true
  a.clipSounds = { r1: { gain: 1, fx: [{ id: 'f2', type: 'delay', on: false, p: { time: 0.75, feedback: 0.4, mix: 0.3 } }] }, r2: {}, r3: { fadeIn: 0.1 } }
  a.clips = [
    { id: 'c1', trackId: t1.id, songId: 's1', pad: 0, start: 0, length: 3, offset: 0, soundRef: 'r1', name: 'Hook', color: '#fff' },
    { id: 'c2', trackId: t1.id, songId: 's1', pad: 0, start: 4, length: 3, offset: 0.25, soundRef: 'r1' },
    { id: 'c3', trackId: t2.id, songId: 'kit1', pad: 0, patternId: 'pat1', start: 0, length: 8, offset: 0, soundRef: 'r2' },
    {
      id: 'c4',
      trackId: t3.id,
      songId: 'kit',
      pad: 1,
      start: 8,
      length: 2,
      offset: 0,
      soundRef: 'r3',
      chop: { slices: [{ id: 'x1', from: 0, to: 0.2, beat: 0, n: 1, color: '#000', mute: true }, { id: 'x2', from: 0.2, to: 0.4, beat: 1, n: 2, reverse: true, pitch: 2, gain: -1 }], orig: { length: 1, offset: 0 } },
    },
  ]
  a.markers = [{ id: 'm1', beat: 4, name: 'Verse' }]
  a.timeSigs = [{ bar: 0, num: 4, den: 4 }, { bar: 4, num: 7, den: 8 }]
  a.loop = { start: 4, end: 12, on: true }
  const second = newArrangement('Arrangement 2')
  p.arrangements.push(second)
  p.arrangementId = second.id
  return p
}
