import { beforeEach, describe, expect, it } from 'vitest'
import { rootsOf, deepHits } from '../audio/bassMix'
import { BASS_SR, renderBass } from '../audio/bassSynth'
import { useStore } from '../store'
import { arr, makeSong, project, richProject, st, withSongs } from '../test/helpers'
import { accident, bassToPlaylist, newBass, rekey, reroll, setBars, setBass, setChop, setKey, setLock, setNotes, setSound, setWild, toggleKick } from './bass'
import { bassKey } from './bassIdeas'
import { duckLevel, ducksFor, lineKicks } from './duck'
import { clipEvents } from './events'
import { inScale } from './piano'
import { upgradeProject } from './upgrade'
import { clone } from './util'
import type { BassSound, Pattern } from './types'

const beat: Pattern = {
  id: 'beat', name: 'Beat 1', color: '#fff', bank: 'kit', length: 4,
  hits: [{ id: 'a', pad: 0, beat: 0 }, { id: 'b', pad: 0, beat: 2.5 }, { id: 'c', pad: 1, beat: 1 }],
  seq: { res: 4, bars: 1, swing: 0, human: 0, rows: [{ pad: 0, steps: Array.from({ length: 16 }, (_, i) => (i === 0 || i === 10 ? { v: 1 } : null)) }, { pad: 1, steps: Array.from({ length: 16 }, (_, i) => (i === 4 ? { v: 1 } : null)) }] },
}
const heard = { key: 'A minor', roots: [9, 9, 5, 5], kicks: [0, 4], beats: 8 }
let id = ''
const song = () => project().songs.find((s) => s.id === id)!
const bass = () => song().bass!

beforeEach(() => {
  withSongs([
    makeSong('s', [{ start: 0, end: 4, sound: {} }], { key: 'A minor' }),
    makeSong('kitsong', [{ start: 0, end: 0.4, name: 'Kick', sound: {} }, { start: 1, end: 1.4, name: 'Snare', sound: {} }]),
  ], 120)
  useStore.setState({ project: { ...project(), patterns: [{ ...beat, bank: 'kitsong' }] } })
  id = newBass({ songId: 's', pad: 0 }, heard)
})

describe('a new bass', () => {
  it('has a line in the chop’s key, follows the beat, and is one undo step', () => {
    expect(bass().length).toBe(8)
    expect(bass().kick).toEqual({ pattern: 'beat' })
    expect(lineKicks(project(), bass())).toEqual([0, 2.5, 4, 6.5])
    expect(bass().notes.length).toBeGreaterThan(1)
    expect(bass().notes.every((n) => inScale(n.pitch, 9, 'minor'))).toBe(true)
    st().undo()
    expect(project().songs).toHaveLength(2)
    expect(st().bass).toBeNull()
    st().redo()
    expect(bass().notes.length).toBeGreaterThan(1)
  })
  it('leaves the open song open', () => expect(st().songId).toBe('s'))
})

describe('changing it', () => {
  it('reroll and accident can be undone one by one', () => {
    const a = bass().notes
    reroll(id, heard.roots, 42)
    const b = bass().notes
    accident(id, 3)
    expect(bass().notes).not.toEqual(b)
    st().undo()
    expect(bass().notes).toEqual(b)
    st().undo()
    expect(bass().notes).toEqual(a)
  })
  it('simple to wild rewrites an idea, but not your own notes', () => {
    const before = bass().notes
    setWild(id, 1, heard.roots)
    expect(bass().notes).not.toEqual(before)
    setNotes(id, [{ id: 'mine', beat: 1, length: 1, pitch: 33, v: 1 }])
    setWild(id, 0, heard.roots)
    expect(bass().notes.map((n) => n.id)).toEqual(['mine'])
    reroll(id)
    expect(bass().notes.map((n) => n.id)).not.toEqual(['mine'])
  })
  it('a lock keeps its beat through a reroll', () => {
    setNotes(id, [{ id: 'mine', beat: 4, length: 1, pitch: 40, v: 1 }])
    setLock(id, 4, true)
    for (let seed = 1; seed < 20; seed++) reroll(id, undefined, seed)
    expect(bass().notes.find((n) => n.id === 'mine')).toMatchObject({ beat: 4, pitch: 40 })
  })
  it('correcting the key moves the notes into it, and another chop leaves it', () => {
    setKey(id, 'C# major')
    expect(song().key).toBe('C# major')
    expect(bass().notes.every((n) => inScale(n.pitch, 1, 'major'))).toBe(true)
    setChop(id, { songId: 's', pad: 0 }, { ...heard, key: 'D minor' })
    expect(song().key).toBe('C# major')
  })
  it('correcting to the relative key keeps every note: they are the same notes', () => {
    const before = bass().notes
    setKey(id, 'C major')
    expect(bass().notes).toEqual(before)
  })
  it('rekey takes the closest way', () => {
    expect(rekey([{ id: 'x', beat: 0, length: 1, pitch: 33, v: 1 }], bassKey('A minor'), bassKey('G minor'))[0].pitch).toBe(31)
  })
  it('more bars repeat the line, fewer cut it', () => {
    const n = bass().notes
    setBars(id, 4)
    expect(bass().notes).toHaveLength(n.length * 2)
    expect(bass().notes[n.length].beat).toBe(n[0].beat + 8)
    setBars(id, 2)
    expect(bass().notes.map((x) => x.beat)).toEqual(n.map((x) => x.beat))
  })
  it('a click in the kick row changes the beat itself', () => {
    expect(toggleKick(id, 5)).toBe(true) // beat 1 of the second time round
    expect(lineKicks(project(), bass())).toEqual([0, 1, 2.5, 4, 5, 6.5])
    toggleKick(id, 0)
    expect(lineKicks(project(), bass())).toEqual([1, 2.5, 5, 6.5])
  })
})

describe('in the playlist', () => {
  it('comes with its chop and beat, as long as the line', () => {
    bassToPlaylist(id, 8)
    expect(arr().clips.map((c) => [c.patternId ?? c.songId, c.start, c.length])).toEqual([['s', 0, 8], ['beat', 0, 8], [id, 0, 8]])
    expect(new Set(arr().clips.map((c) => c.trackId)).size).toBe(3)
    st().undo()
    expect(arr().clips).toHaveLength(0)
  })
  it('repeats when it is stretched, also from a trimmed start', () => {
    bassToPlaylist(id, 8)
    const c = { ...arr().clips.find((x) => x.songId === id)!, length: 20, offset: 1 } // 1 s = 2 beats in
    expect(clipEvents(project(), arr(), c).map((e) => [e.startBeat, e.lengthBeats, e.offset])).toEqual([[0, 6, 1], [6, 8, 0], [14, 6, 0]])
  })
  it('stays in time at another tempo', () => {
    bassToPlaylist(id, 8)
    st().update((p) => void (p.bpm = 60))
    const e = clipEvents(project(), arr(), arr().clips.find((x) => x.songId === id)!)[0]
    expect(e.cut.end - e.cut.start).toBe(8)
  })
})

describe('duck', () => {
  const evOf = (what: string) => clipEvents(project(), arr(), arr().clips.find((c) => (c.patternId ?? c.songId) === what)!)
  it('is off at first, then ducks only what it should, on every kick of the beat', () => {
    bassToPlaylist(id, 8)
    expect(evOf('s')[0].duck).toBeUndefined()
    setBass(id, (b) => void (b.duck.chop = 0.5))
    expect(evOf('s')[0].duck).toEqual([{ at: [0, 1.25, 2, 3.25], depth: 0.5, time: 0.18 }])
    expect(evOf(id)[0].duck).toBeUndefined()
    expect(evOf('beat').every((e) => !e.duck)).toBe(true)
    setBass(id, (b) => void (b.duck.bass = 1))
    expect(evOf(id)[0].duck).toHaveLength(1)
  })
  it('the chop is only ducked while the bass is in the playlist', () => {
    bassToPlaylist(id, 8)
    setBass(id, (b) => void (b.duck.chop = 0.5))
    const a = { ...arr(), clips: arr().clips.filter((c) => c.songId !== id) }
    expect(ducksFor(project(), a, clipEvents(project(), a, a.clips[0])[0])).toBeUndefined()
  })
  it('goes down on the kick and comes back smoothly', () => {
    const d = [{ at: [1], depth: 0.8, time: 0.2 }]
    expect(duckLevel(d, 0.9)).toBe(1)
    expect(duckLevel(d, 1)).toBeCloseTo(0.2)
    expect(duckLevel(d, 1.1)).toBeCloseTo(0.6)
    expect(duckLevel(d, 1.3)).toBe(1)
  })
})

describe('the sound', () => {
  const line = { length: 2, notes: [{ id: 'a', beat: 0, length: 1, pitch: 33, v: 1 }, { id: 'b', beat: 1, length: 1, pitch: 45, v: 1 }] }
  const p = { tone: 0.4, drive: 0.2, length: 0.8, glide: 0 }
  const rms = (x: Float32Array, a: number, b: number) => Math.sqrt(x.slice(a * BASS_SR, b * BASS_SR).reduce((s, v) => s + v * v, 0) / ((b - a) * BASS_SR))
  /** Pitch from how often a low-passed wave comes up through zero. */
  const pitchAt = (x: Float32Array, a: number, b: number) => {
    const ups: number[] = []
    for (let i = Math.round(a * BASS_SR); i < b * BASS_SR; i++) if (x[i - 1] < 0 && x[i] >= 0) ups.push(i)
    return (BASS_SR * (ups.length - 1)) / (ups[ups.length - 1] - ups[0])
  }
  it.each(['sub', '808', 'guitar', 'synth'] as BassSound[])('%s: loud enough, never clips, ends in silence', (sound) => {
    for (const k of [0, 0.5, 1]) {
      const x = renderBass({ ...line, sound, p: { tone: k, drive: k, length: 0.8, glide: k } }, 120)
      expect(x).toHaveLength(BASS_SR)
      const peak = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
      expect(peak).toBeLessThan(1)
      expect(peak).toBeGreaterThan(0.25)
      expect(x.every(Number.isFinite)).toBe(true)
      expect(Math.abs(x[x.length - 1])).toBeLessThan(1e-3)
    }
  })
  it('plays the right notes', () => {
    const x = renderBass({ ...line, sound: 'sub', p }, 60)
    expect(pitchAt(x, 0.3, 0.8)).toBeCloseTo(55, 0)
    expect(pitchAt(x, 1.3, 1.8)).toBeCloseTo(110, 0)
  })
  it('glide slides from note to note when they touch, and only then', () => {
    const at = (glide: number, length: number) => pitchAt(renderBass({ length: 2, notes: [{ ...line.notes[0], length }, line.notes[1]], sound: 'sub', p: { ...p, glide } }, 60), 1.01, 1.08)
    expect(at(1, 1)).toBeLessThan(90)
    expect(at(0, 1)).toBeGreaterThan(104)
    expect(at(1, 0.8)).toBeGreaterThan(104)
  })
  it('length makes notes shorter', () => {
    const tail = (length: number) => rms(renderBass({ ...line, sound: '808', p: { ...p, length } }, 60), 0.5, 0.8)
    expect(tail(0.1)).toBeLessThan(tail(1) * 0.1)
  })
  it('a new sound brings its own knobs', () => {
    setSound(id, 'guitar')
    expect(bass().p.glide).toBe(0.1)
  })
})

describe('listening to the chop', () => {
  it('finds the root notes of chords in the key', () => {
    const chord = (...n: number[]) => Array.from({ length: 12 }, (_, i) => (n.includes(i) ? 1 : 0.05))
    expect(rootsOf([chord(9, 0, 4), chord(5, 9, 0), chord(0, 4, 7), chord(7, 11, 2)], bassKey('A minor'))).toEqual([9, 5, 0, 7])
  })
  it('finds deep hits and not high ones', () => {
    const sr = 44100
    const x = new Float32Array(sr * 2)
    const hit = (t: number, f: number) => {
      for (let i = 0; i < sr * 0.15; i++) x[Math.round(t * sr) + i] += Math.sin((2 * Math.PI * f * i) / sr) * Math.exp(-i / (sr * 0.05))
    }
    hit(0.25, 55)
    hit(0.75, 3000)
    hit(1.25, 60)
    const t = deepHits(x, sr)
    expect(t).toHaveLength(2)
    expect(t[0]).toBeCloseTo(0.25, 1)
    expect(t[1]).toBeCloseTo(1.25, 1)
    expect(deepHits(new Float32Array(sr), sr)).toEqual([])
  })
})

describe('old projects', () => {
  it('a project from before the bass opens exactly as it was, and plays the same', () => {
    const old = richProject()
    const before = clone(old)
    expect(clone(upgradeProject(old))).toEqual(before)
    expect(JSON.stringify(old)).not.toContain('"bass":{')
    const evs = old.arrangements[0].clips.flatMap((c) => clipEvents(old, old.arrangements[0], c))
    expect(evs.length).toBeGreaterThan(3)
    expect(evs.every((e) => !('duck' in e))).toBe(true)
  })
  it('a very old one without kit and takes gets what it misses, and can have a bass', () => {
    const old = upgradeProject({ version: 2, bpm: 100, songs: [{ id: 'x', name: 'Old', duration: 5, color: '#fff', pads: [{ start: 0, end: 2, sound: {} }] }] } as never)
    expect(old.songs[0].pads).toHaveLength(16)
    useStore.setState({ project: old, past: [], future: [] })
    id = newBass({ songId: 'x', pad: 0 }, { key: null, roots: [], kicks: [0], beats: 3 })
    expect(song().key).toBe('C minor')
    expect(bass().notes.length).toBeGreaterThan(1)
  })
  it('a bass survives saving and loading, and missing settings are filled in', () => {
    expect(clone(upgradeProject(clone(project())))).toEqual(clone(project()))
    const p = clone(project())
    const b = p.songs.find((s) => s.bass)!.bass as unknown as Record<string, unknown>
    for (const k of ['duck', 'locks', 'idea', 'kick']) delete b[k]
    upgradeProject(p)
    expect(p.songs.find((s) => s.bass)!.bass).toMatchObject({ duck: { bass: 0, chop: 0, time: 0.18 }, locks: [], kick: {} })
  })
})
