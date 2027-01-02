import { roleOfName } from './drumRoles'
import { beatsToSeconds, bankPads, resolvePad, secondsToBeats } from './sound'
import { KIT_ID, type Arrangement, type Bass, type Id, type Project } from './types'

/**
 * Duck: the bass or the chop goes down on each kick and comes back. It knows where the kicks are
 * instead of listening for them, so playback and export are exactly the same.
 */

/** at: kicks in seconds after the sound starts (also some just before it). depth: 0…1. time: seconds to come back. */
export type Duck = { at: number[]; depth: number; time: number }

/** The pads of a bank that are kicks. */
export function kickPads(project: Project, bank: Id): number[] {
  const song = project.songs.find((s) => s.id === bank)
  return bankPads(project, bank).flatMap((r, i) => {
    if (!r) return []
    const voice = song?.drums?.[i]
    return (voice ? voice.kind === 'kick' : roleOfName(r.cut.name) === 'kick') ? [i] : []
  })
}
/** Where the kicks of a beat or take hit, in beats. */
export function patternKicks(project: Project, id: Id | undefined): { beats: number[]; length: number } | null {
  const pat = id ? project.patterns.find((p) => p.id === id) : undefined
  if (!pat || pat.length <= 0) return null
  const pads = kickPads(project, pat.bank)
  return { beats: pat.hits.filter((h) => !h.mute && pads.includes(h.pad)).map((h) => h.beat), length: pat.length }
}
/** The kicks under a bassline, over its whole length. */
export function lineKicks(project: Project, bass: Pick<Bass, 'kick' | 'length'>): number[] {
  const pat = patternKicks(project, bass.kick.pattern)
  if (!pat) return (bass.kick.hits ?? []).filter((b) => b < bass.length)
  const out: number[] = []
  for (let at = 0; at < bass.length - 1e-6; at += pat.length) out.push(...pat.beats.map((b) => at + b).filter((b) => b < bass.length - 1e-6))
  return out.sort((a, b) => a - b)
}

const known = new WeakMap<Project, WeakMap<Arrangement, Map<Id, number[]>>>()
/** Every kick of a bassline's beat in the playlist. If the beat isn't there: the line's own kicks, wherever the line plays. */
function kicksIn(project: Project, arr: Arrangement, bassId: Id, bass: Bass): number[] {
  let arrs = known.get(project)
  if (!arrs) known.set(project, (arrs = new WeakMap()))
  let map = arrs.get(arr)
  if (!map) arrs.set(arr, (map = new Map()))
  const hit = map.get(bassId)
  if (hit) return hit
  const out: number[] = []
  const tile = (beats: number[], length: number, start: number, end: number, offset: number) => {
    for (let at = start - (offset % length); at < end; at += length) out.push(...beats.map((b) => at + b).filter((b) => b >= start - 1e-6 && b < end - 1e-6))
  }
  const pat = patternKicks(project, bass.kick.pattern)
  const blocks = pat ? arr.clips.filter((c) => c.patternId === bass.kick.pattern) : []
  if (pat && blocks.length) for (const c of blocks) tile(pat.beats, pat.length, c.start, c.start + c.length, secondsToBeats(c.offset, project.bpm))
  else for (const c of arr.clips) if (c.songId === bassId && !c.patternId) tile(lineKicks(project, bass), bass.length, c.start, c.start + c.length, secondsToBeats(c.offset, project.bpm))
  out.sort((a, b) => a - b)
  map.set(bassId, out)
  return out
}

/** How a sound in the playlist is ducked. The chop's song ducks wherever its bassline is in the playlist too. */
export function ducksFor(project: Project, arr: Arrangement, ev: { song: { id: Id }; pad?: number; startBeat: number; lengthBeats: number }): Duck[] | undefined {
  const out: Duck[] = []
  for (const s of project.songs) {
    const b = s.bass
    if (!b || (!b.duck.bass && !b.duck.chop)) continue
    const own = ev.song.id === s.id
    const chop = b.chop && (b.chop.songId === KIT_ID ? resolvePad(project, KIT_ID, b.chop.pad)?.song.id : b.chop.songId)
    const depth = own ? b.duck.bass : ev.song.id === chop ? b.duck.chop : 0
    if (!depth || (!own && !arr.clips.some((c) => c.songId === s.id && !c.patternId))) continue
    // A kick never ducks itself (its beat may be made of the same song).
    const pat = b.kick.pattern && project.patterns.find((p) => p.id === b.kick.pattern)
    if (!own && pat && ev.pad !== undefined && kickPads(project, pat.bank).includes(ev.pad)) continue
    const before = secondsToBeats(b.duck.time * 1.5, project.bpm)
    const at = kicksIn(project, arr, s.id, b)
      .filter((k) => k > ev.startBeat - before && k < ev.startBeat + ev.lengthBeats)
      .map((k) => +beatsToSeconds(k - ev.startBeat, project.bpm).toFixed(4))
    if (at.length) out.push({ at, depth, time: b.duck.time })
  }
  return out.length ? out : undefined
}

/** Seconds before a kick in which the sound goes down, so nothing clicks. */
const DOWN = 0.006
/** How loud a ducked sound is t seconds after it starts (0…1). */
export function duckLevel(ducks: Duck[], t: number): number {
  let level = 1
  for (const d of ducks)
    for (const k of d.at) {
      const x = t - k
      if (x < -DOWN || x > d.time) continue
      const dip = x < 0 ? 1 + x / DOWN : 0.5 + 0.5 * Math.cos((Math.PI * x) / d.time)
      level = Math.min(level, 1 - Math.min(1, d.depth) * dip)
    }
  return level
}
