import { PAD_COLORS, SONG_COLORS, emptyPads, newTrack, currentArrangement, songById, useStore, type Draft, type Song } from '../store'
import { bassIdea, bassKey, intoRange, keepLocked, oneVoice, type BassKey } from './bassIdeas'
import { setSeq } from './drums'
import { kickPads, lineKicks, patternKicks } from './duck'
import { happyAccident } from './happyAccident'
import { snapToScale } from './piano'
import { beatsToSeconds, uid } from './sound'
import type { Bass, BassNote, BassSound, Clip, Id, Project } from './types'
import { BPB, arrOf } from './util'

/**
 * Basslines. A bass is a song whose audio is made from its notes (audio/bassSync.ts), with one pad that
 * plays the whole line. Everything that changes one is here, so undo and autosave come for free.
 */

const st = () => useStore.getState()

/** What each sound starts with. */
export const BASS_SOUNDS: { v: BassSound; label: string; title: string; p: Bass['p'] }[] = [
  { v: 'sub', label: 'Sub', title: 'Deep and round: you feel it more than you hear it', p: { tone: 0.3, drive: 0.1, length: 0.8, glide: 0.15 } },
  { v: '808', label: '808', title: 'Hits hard and slides between notes that touch', p: { tone: 0.45, drive: 0.3, length: 0.75, glide: 0.45 } },
  { v: 'guitar', label: 'Guitar', title: 'A plucked bass guitar', p: { tone: 0.55, drive: 0.1, length: 0.75, glide: 0.1 } },
  { v: 'synth', label: 'Synth', title: 'A buzzing synth that opens on each note', p: { tone: 0.4, drive: 0.15, length: 0.65, glide: 0.25 } },
]

/** What was heard in the chop. roots: its root note in each half bar (0 = C). */
export type Heard = { key: string | null; roots: number[]; kicks: number[]; beats: number }

const ideaOf = (p: Project, song: Song, bass: Bass, roots: number[] | undefined, seed: number) =>
  keepLocked(bass.notes, bassIdea({ key: bassKey(song.key), length: bass.length, kicks: lineKicks(p, bass), roots, wild: bass.idea.wild, seed }), bass.locks, bass.length)
const newSeed = () => 1 + Math.floor(Math.random() * 1e6)

/** Whole bars for a chop: 2, 4 or 8. */
export const barsFor = (beats: number) => (beats > 4.6 * BPB ? 8 : beats > 2.3 * BPB ? 4 : 2)

/** The beat a new bass follows: one with a kick that is in the playlist, else the open one, else the newest. */
export function bestBeat(): Id | undefined {
  const { project, patternId } = st()
  const good = (id: Id | null | undefined) => !!id && !!patternKicks(project, id)?.beats.length
  const placed = currentArrangement(st()).clips.find((c) => good(c.patternId))?.patternId
  return placed ?? (good(patternId) ? patternId! : [...project.patterns].reverse().find((p) => good(p.id))?.id)
}

/** A new bass for a chop, with a first idea in it. One undo step. */
export function newBass(chop: Bass['chop'], heard: Heard): Id {
  const id = uid()
  const project = st().project
  const n = project.songs.filter((s) => s.bass).length + 1
  const pattern = bestBeat()
  const bass: Bass = {
    notes: [],
    length: barsFor(heard.beats) * BPB,
    sound: '808',
    p: { ...BASS_SOUNDS[1].p },
    chop,
    kick: pattern ? { pattern } : { hits: heard.kicks },
    duck: { bass: 0, chop: 0, time: 0.18 },
    idea: { wild: 0.3, seed: newSeed() },
    locks: [],
  }
  const length = beatsToSeconds(bass.length, project.bpm)
  const song: Song = {
    id,
    name: `Bass ${n}`,
    duration: length,
    bpm: null,
    key: heard.key ?? 'C minor',
    color: SONG_COLORS[project.songs.length % SONG_COLORS.length],
    // Another pitch must not change its speed: it would run out of time.
    sound: { repitch: false, gain: -6 },
    pads: Object.assign(emptyPads(), { 0: { start: 0, end: length, sound: {} } }),
    section: { start: 0, end: length },
    sectionCuts: [],
    bass,
  }
  bass.notes = ideaOf(project, song, bass, heard.roots, bass.idea.seed)
  st().update((p) => void p.songs.push(song))
  st().set({ bass: id })
  return id
}

/** Change a bass. Changes with the same key in a row are one undo step. */
export function setBass(id: Id, recipe: (b: Draft<Bass>, song: Draft<Song>) => void, key?: string) {
  st().update((p) => {
    const song = p.songs.find((s) => s.id === id)
    if (song?.bass) recipe(song.bass, song)
  }, key)
}
/** Notes changed by hand. */
export const setNotes = (id: Id, notes: BassNote[], key?: string) =>
  setBass(id, (b) => {
    b.notes = oneVoice(notes, b.length)
    b.idea.touched = true
  }, key)

export const setSound = (id: Id, sound: BassSound) =>
  setBass(id, (b) => {
    b.sound = sound
    b.p = { ...BASS_SOUNDS.find((x) => x.v === sound)!.p }
  })

/** Another idea (Bassline Ideas). */
export function reroll(id: Id, roots?: number[], seed = newSeed()) {
  const { project } = st()
  const song = songById(st(), id)
  if (!song?.bass) return
  const notes = ideaOf(project, song, song.bass, roots, seed)
  setBass(id, (b) => {
    b.notes = notes
    b.idea = { wild: b.idea.wild, seed }
  })
}
/** Simple to wild. An idea you haven't changed follows along; your own notes stay until the next reroll. */
export function setWild(id: Id, wild: number, roots?: number[]) {
  const song = songById(st(), id)
  if (!song?.bass) return
  const next = { ...song.bass, idea: { ...song.bass.idea, wild } }
  const notes = next.idea.touched ? null : ideaOf(st().project, song, next, roots, next.idea.seed)
  setBass(id, (b) => {
    b.idea.wild = wild
    if (notes) b.notes = notes
  }, `basswild-${id}`)
}

/** A small surprise (Happy Accident). Returns the notes that changed. */
export function accident(id: Id, seed = newSeed()): Id[] {
  const song = songById(st(), id)
  if (!song?.bass) return []
  const { notes, changed } = happyAccident(song.bass.notes, { key: bassKey(song.key), length: song.bass.length, locks: song.bass.locks, seed })
  setBass(id, (b) => {
    b.notes = notes
    b.idea.touched = true
  })
  return changed
}

/** Move notes from one key into another, the closest way. */
export function rekey(notes: BassNote[], from: BassKey, to: BassKey): BassNote[] {
  let by = (((to.root - from.root) % 12) + 12) % 12
  if (by > 6) by -= 12
  return notes.map((n) => ({ ...n, pitch: intoRange(snapToScale(n.pitch + by, to.root, to.scale)) }))
}
/** Correct the key: the chop still sounds the same, so only notes that don't fit the new key move, to the nearest one that does. */
export function setKey(id: Id, key: string) {
  setBass(id, (b, song) => {
    const to = bassKey(key)
    b.notes = b.notes.map((n) => ({ ...n, pitch: intoRange(snapToScale(n.pitch, to.root, to.scale)) }))
    b.keySet = true
    song.key = key
  })
}

/** Another chop: its key and its kicks come along, and an untouched idea is written again for it. */
export function setChop(id: Id, chop: Bass['chop'], heard: Heard) {
  const song = songById(st(), id)
  if (!song?.bass) return
  const old = song.bass
  const key = old.keySet || !heard.key ? song.key : heard.key
  const next: Bass = { ...old, chop, kick: old.kick.pattern ? old.kick : { hits: heard.kicks } }
  next.notes = old.idea.touched || old.locks.length ? rekey(old.notes, bassKey(song.key), bassKey(key)) : ideaOf(st().project, { ...song, key }, next, heard.roots, old.idea.seed)
  setBass(id, (b, s) => {
    Object.assign(b, next)
    s.key = key
  })
}

/** Longer: the line repeats into the new bars. Shorter: the end goes. */
export function setBars(id: Id, bars: number) {
  setBass(id, (b, song) => {
    const length = bars * BPB
    const old = b.length
    const notes = b.notes.map((n) => ({ ...n }))
    for (let at = old; at < length; at += old) notes.push(...b.notes.map((n) => ({ ...n, id: uid(), beat: n.beat + at })))
    if (!b.kick.pattern && b.kick.hits && length > old) b.kick.hits = [0, 1, 2, 3].flatMap((k) => b.kick.hits!.map((h) => h + k * old)).filter((h) => h < length)
    b.notes = oneVoice(notes, length)
    b.locks = b.locks.filter((l) => l < length)
    b.length = length
    song.duration = song.section.end = beatsToSeconds(length, st().project.bpm)
    if (song.pads[0]) song.pads[0].end = song.duration
  })
}

export const setLock = (id: Id, beat: number, on: boolean, key?: string) =>
  setBass(id, (b) => {
    b.locks = b.locks.filter((x) => x !== beat)
    if (on) b.locks = [...b.locks, beat].sort((x, y) => x - y)
  }, key)

export const setKick = (id: Id, kick: Bass['kick']) => setBass(id, (b) => void (b.kick = kick))

/** A click in the kick row: changes the beat itself, or the kicks found in the chop. False: this take can't be changed here. */
export function toggleKick(id: Id, beat: number): boolean {
  const { project } = st()
  const bass = songById(st(), id)?.bass
  if (!bass) return false
  const pat = bass.kick.pattern && project.patterns.find((p) => p.id === bass.kick.pattern)
  if (!pat) {
    setBass(id, (b) => {
      const hits = b.kick.hits ?? []
      const near = hits.filter((h) => Math.abs(h - beat) < 0.13)
      b.kick = { hits: near.length ? hits.filter((h) => !near.includes(h)) : [...hits, beat].sort((x, y) => x - y) }
    })
    return true
  }
  const pads = kickPads(project, pat.bank)
  if (!pat.seq || !pads.length) return false
  const step = Math.round((beat % pat.length) * pat.seq.res)
  setSeq(pat.id, (seq) => {
    const rows = seq.rows.filter((r) => pads.includes(r.pad))
    if (rows.some((r) => r.steps[step])) for (const r of rows) r.steps[step] = null
    else if (rows[0]) rows[0].steps[step] = { v: 1 }
  })
  return true
}

// ---------- the playlist ----------

/** How often a chop comes round under the bass, in beats: whole bars, or a part of a bar for short ones. */
export function chopPeriod(beats: number): number {
  if (beats >= 2.9) return Math.max(1, Math.round(beats / BPB)) * BPB
  return beats > 1.3 ? 2 : 1
}

/**
 * Put the bass in the playlist, under its chop: as long as the chop there. The chop and the beat come along
 * if they aren't in the playlist yet. A bass that is already there is added again after the last one.
 */
export function bassToPlaylist(id: Id, chopBeats: number) {
  const s = st()
  const song = songById(s, id)
  const bass = song?.bass
  if (!song || !bass) return
  const arr = currentArrangement(s)
  const ofChop = (c: Clip) => !!bass.chop && !c.patternId && c.songId === bass.chop.songId && c.pad === bass.chop.pad
  const chops = arr.clips.filter(ofChop).sort((a, b) => a.start - b.start)
  const mine = arr.clips.filter((c) => c.songId === id)
  const again = mine.length > 0
  const start = again ? Math.max(...mine.map((c) => c.start + c.length)) : (chops[0]?.start ?? 0)
  // Chops right after each other count as one stretch.
  let end = start
  if (!again) for (const c of chops) if (c.start <= end + BPB) end = Math.max(end, c.start + c.length)
  const length = again || end - start < 1 ? bass.length : Math.max(1, Math.round((end - start) / BPB) * BPB || Math.round(end - start))
  const made: Id[] = []
  s.update((p) => {
    const a = arrOf(p)
    const track = (name: string, free: (trackId: Id) => boolean) => {
      const t = a.tracks.find((x) => x.name === name && free(x.id)) ?? a.tracks.find((x) => !a.clips.some((c) => c.trackId === x.id)) ?? a.tracks[a.tracks.push(newTrack(a.tracks.length + 1)) - 1]
      if (/^Track \d+$/.test(t.name)) t.name = name
      return t.id
    }
    const open = (from: number, to: number) => (trackId: Id) => !a.clips.some((c) => c.trackId === trackId && c.start < to - 1e-6 && from < c.start + c.length - 1e-6)
    const put = (c: Omit<Clip, 'id' | 'soundRef' | 'offset'>) => {
      const clip: Clip = { ...c, id: uid(), offset: 0, soundRef: uid() }
      a.clipSounds[clip.soundRef] = {}
      a.clips.push(clip)
      made.push(clip.id)
    }
    if (!chops.length && bass.chop && chopBeats > 0) {
      const every = chopPeriod(chopBeats)
      const trackId = track('Chop', open(start, start + length))
      for (let at = 0; at < length - 1e-6; at += every) put({ trackId, songId: bass.chop.songId, pad: bass.chop.pad, start: start + at, length: Math.min(every, chopBeats, length - at) })
    }
    const pat = p.patterns.find((x) => x.id === bass.kick.pattern)
    if (pat && !a.clips.some((c) => c.patternId === pat.id)) put({ trackId: track('Beat', open(start, start + length)), songId: pat.bank, pad: 0, patternId: pat.id, start, length })
    put({ trackId: track('Bass', open(start, start + length)), songId: id, pad: 0, start, length, color: PAD_COLORS[3] })
  })
  s.set({ selectedClips: made.slice(-1) })
}
