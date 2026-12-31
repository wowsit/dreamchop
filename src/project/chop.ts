import { currentArrangement, useStore, type Arrangement, type ChopSlice, type Clip, type Id, type Project, type SoundPatch } from '../store'
import { beatsToSeconds, combine, lengthFactor, resolvePad, secondsToBeats, uid } from './sound'
import type { PlayEvent } from './events'
import type { Cut } from './types'

/**
 * Chopping a playlist clip: the clip plays pieces of its sound, each placed freely on a grid.
 * Only the clip changes, never the pad. Slice from/to are seconds into the pad's sound as it is
 * heard (source time); "beat" is where a piece starts; "at" and "dur" below are played seconds
 * from the clip's start.
 */

const st = () => useStore.getState()
const arrOf = (p: Project) => p.arrangements.find((a) => a.id === p.arrangementId) ?? p.arrangements[0]

export type Laid = ChopSlice & { at: number; dur: number; lf: number }

/** What a slice adds on top of the clip's sound. */
export const slicePatch = (s: ChopSlice): SoundPatch => ({ ...(s.reverse ? { reverse: true } : {}), ...(s.pitch ? { pitch: s.pitch } : {}), ...(s.gain ? { gain: s.gain } : {}) })

function base(project: Project, arr: Arrangement, clip: Clip) {
  const r = resolvePad(project, clip.songId, clip.pad)
  if (!r) return null
  const patches = [...r.patches, arr.clipSounds[clip.soundRef]]
  return { r, patches, rev: combine(...patches).reverse }
}

/** The slices with their played start and length (seconds). */
export function layout(project: Project, arr: Arrangement, clip: Clip, slices = clip.chop?.slices ?? []): Laid[] {
  const b = base(project, arr, clip)
  if (!b) return []
  let end = 0
  return slices.map((s) => {
    const lf = lengthFactor(combine(...b.patches, slicePatch(s)), b.r.song.bpm, project.bpm)
    const dur = (s.to - s.from) * lf
    const at = s.beat !== undefined ? beatsToSeconds(s.beat, project.bpm) : end
    end = at + dur
    return { ...s, at, dur, lf }
  })
}
/** Where the last piece ends. */
export const totalOf = (lay: Laid[]) => lay.reduce((m, x) => Math.max(m, x.at + x.dur), 0)
const strip = ({ at, dur, lf, ...s }: Laid): ChopSlice => (void at, void dur, void lf, s)

/** The source part of the song a slice plays. */
export function sliceCut(project: Project, arr: Arrangement, clip: Clip, s: ChopSlice) {
  const b = base(project, arr, clip)
  if (!b) return null
  const { cut } = b.r
  return { ...cut, start: b.rev ? cut.end - s.to : cut.start + s.from, end: b.rev ? cut.end - s.from : cut.start + s.to }
}

/** The clip's whole sound before chopping (source time 0…len, as heard). */
export function sourceOf(project: Project, arr: Arrangement, clip: Clip) {
  const b = base(project, arr, clip)
  if (!b) return null
  const len = b.r.cut.end - b.r.cut.start
  const songAt = (s: number) => (b.rev ? b.r.cut.end - s : b.r.cut.start + s)
  return { len, rev: b.rev, song: b.r.song, cut: b.r.cut, songAt }
}

/** Play events of a chopped clip: one per slice that isn't muted. */
export function chopEvents(project: Project, arr: Arrangement, clip: Clip): PlayEvent[] {
  const b = base(project, arr, clip)
  if (!b || !clip.chop) return []
  const lay = layout(project, arr, clip)
  const end = beatsToSeconds(clip.length, project.bpm)
  const first = Math.min(...lay.map((x) => x.at))
  const last = totalOf(lay)
  const out: PlayEvent[] = []
  for (const s of lay) {
    if (s.mute) continue
    const a = s.at - clip.offset
    if (a + s.dur <= 1e-4 || a >= end) continue
    const off = Math.max(0, -a)
    const start = Math.max(0, a)
    const len = Math.min(s.dur - off, end - start)
    if (len <= 1e-4) continue
    // The clip's fade in/out belong to its first and last piece only.
    const fades: SoundPatch = { ...(s.at > first + 1e-4 ? { fadeIn: 0 } : {}), ...(s.at + s.dur < last - 1e-4 ? { fadeOut: 0 } : {}) }
    out.push({
      trackId: clip.trackId,
      startBeat: clip.start + secondsToBeats(start, project.bpm),
      lengthBeats: secondsToBeats(len, project.bpm),
      offset: off,
      song: b.r.song,
      cut: sliceCut(project, arr, clip, s)!,
      sound: combine(...b.patches, slicePatch(s), fades),
    })
  }
  return out
}

// ---------- editing ----------
const MIN = 0.01 // shortest piece, source seconds

function current(clipId: Id) {
  const s = st()
  const arr = currentArrangement(s)
  const clip = arr.clips.find((c) => c.id === clipId)
  if (!clip?.chop) return null
  const src = sourceOf(s.project, arr, clip)
  if (!src) return null
  return { s, arr, clip, src, bpm: s.project.bpm, lay: (slices = clip.chop!.slices) => layout(s.project, arr, clip, slices) }
}

/** The pieces a pad was made of, between two source times (one piece for a plain part, or when they overlap). */
function piecesIn(cut: Cut, rev: boolean, from: number, to: number): { from: number; to: number }[] {
  const all = (cut.joined?.parts ?? [])
    .map((p) => (rev ? { from: cut.end - p.at - p.len, to: cut.end - p.at } : { from: p.at - cut.start, to: p.at + p.len - cut.start }))
    .map((p) => ({ from: Math.max(from, p.from), to: Math.min(to, p.to) }))
    .filter((p) => p.to - p.from >= 0.01)
    .sort((a, b) => a.from - b.from)
  const clash = all.some((p, i) => i > 0 && p.from < all[i - 1].to - 1e-4)
  return all.length && !clash ? all : [{ from, to }]
}

/** Give a clip a chop (one slice: what it plays now, or the pieces its pad is made of). Old chops get their beats filled in. */
export function startChop(clipId: Id) {
  const s = st()
  const arr = currentArrangement(s)
  const clip = arr.clips.find((c) => c.id === clipId)
  if (!clip || clip.patternId) return
  if (clip.chop) {
    if (clip.chop.slices.some((x) => x.beat === undefined)) write(clipId, layout(s.project, arr, clip).map(strip), `chop-start-${clipId}`)
    return
  }
  const b = base(s.project, arr, clip)
  if (!b) return
  const lf = lengthFactor(combine(...b.patches), b.r.song.bpm, s.project.bpm)
  const len = b.r.cut.end - b.r.cut.start
  const from = Math.min(len, clip.offset / lf)
  const to = Math.min(len, from + beatsToSeconds(clip.length, s.project.bpm) / lf)
  if (to - from < 0.01) return
  const parts = piecesIn(b.r.cut, b.rev, from, to)
  const slices = parts.map((x, i): ChopSlice => ({ id: uid(), ...x, beat: secondsToBeats((x.from - from) * lf, s.project.bpm), n: i + 1 }))
  s.update((p) => {
    const c = arrOf(p).clips.find((x) => x.id === clipId)
    if (c) c.chop = { slices, orig: { length: clip.length, offset: clip.offset } }
  }, `chop-start-${clipId}`)
}

/** Store new slices (every one gets its beat); the clip becomes as long as all of them. */
function write(clipId: Id, slices: ChopSlice[], key?: string) {
  const s = st()
  const arr = currentArrangement(s)
  const clip = arr.clips.find((c) => c.id === clipId)
  if (!clip?.chop) return
  const lay = layout(s.project, arr, clip, slices)
  // new pieces get the next free number; numbers never change after that
  let top = lay.reduce((m, l) => Math.max(m, l.n ?? 0), 0)
  const fixed = lay.map((l) => ({ ...strip(l), beat: Math.max(0, secondsToBeats(l.at, s.project.bpm)), n: l.n ?? ++top }))
  const total = totalOf(lay)
  s.update((p) => {
    const c = arrOf(p).clips.find((x) => x.id === clipId)
    if (!c?.chop) return
    c.chop.slices = fixed
    c.length = Math.max(0.01, secondsToBeats(total, p.bpm))
    c.offset = 0
  }, key)
}

/** Back to the clip as it was before chopping. */
export function resetChop(clipId: Id) {
  st().update((p) => {
    const c = arrOf(p).clips.find((x) => x.id === clipId)
    if (!c?.chop) return
    c.length = c.chop.orig.length
    c.offset = c.chop.orig.offset
    delete c.chop
  })
}

/** Cut pieces at these played times (only the pieces in ids, or all). Returns the new pieces' ids. */
export function cutPieces(clipId: Id, times: number[], ids?: Id[], key?: string): Id[] {
  const c = current(clipId)
  if (!c || !times.length) return []
  const made: Id[] = []
  let out = c.lay()
  for (const t of [...times].sort((x, y) => x - y)) {
    const next: Laid[] = []
    for (const l of out) {
      if ((ids && !ids.includes(l.id) && !made.includes(l.id)) || t <= l.at + 0.002 || t >= l.at + l.dur - 0.002) {
        next.push(l)
        continue
      }
      const src = (t - l.at) / l.lf
      const id = uid()
      made.push(id)
      if (!l.reverse) next.push({ ...l, to: l.from + src, dur: t - l.at }, { ...l, id, n: undefined, from: l.from + src, at: t, dur: l.at + l.dur - t })
      else next.push({ ...l, from: l.to - src, dur: t - l.at }, { ...l, id, n: undefined, to: l.to - src, at: t, dur: l.at + l.dur - t })
    }
    out = next
  }
  write(
    clipId,
    out.map((l) => ({ ...strip(l), beat: secondsToBeats(l.at, c.bpm) })),
    key,
  )
  return made
}

/**
 * Move pieces by d beats from where they were when the drag began (from). With copy, copies move
 * and the originals stay. Returns the ids of the pieces that moved.
 */
export function movePieces(clipId: Id, from: ChopSlice[], ids: Id[], d: number, key?: string, copy?: Id[]): Id[] {
  const moving = from.filter((x) => ids.includes(x.id))
  if (!moving.length) return []
  const lo = Math.min(...moving.map((x) => x.beat ?? 0))
  const dd = Math.max(-lo, d)
  const moved = moving.map((x, i) => ({ ...x, id: copy ? copy[i] : x.id, n: copy ? undefined : x.n, beat: (x.beat ?? 0) + dd }))
  const rest = copy ? from : from.filter((x) => !ids.includes(x.id))
  write(clipId, [...rest, ...moved], key)
  return moved.map((x) => x.id)
}

/** Drag a piece's start or end by d played seconds (from the slices as they were). */
export function trimPiece(clipId: Id, from: ChopSlice[], id: Id, side: 'start' | 'end', d: number, key?: string) {
  const c = current(clipId)
  if (!c) return
  const lay = c.lay(from)
  const l = lay.find((x) => x.id === id)
  if (!l) return
  const len = c.src.len
  let u = d / l.lf // source seconds
  let p: ChopSlice
  if (side === 'start') {
    // positive u: shorter from the start
    const maxBack = Math.min(l.reverse ? len - l.to : l.from, l.at / l.lf)
    u = Math.max(-maxBack, Math.min(l.to - l.from - MIN, u))
    p = l.reverse ? { ...strip(l), to: l.to - u } : { ...strip(l), from: l.from + u }
    p.beat = secondsToBeats(l.at + u * l.lf, c.bpm)
  } else {
    // positive u: longer at the end
    const maxOut = l.reverse ? l.from : len - l.to
    u = Math.max(-(l.to - l.from - MIN), Math.min(maxOut, u))
    p = l.reverse ? { ...strip(l), from: l.from - u } : { ...strip(l), to: l.to + u }
  }
  write(
    clipId,
    from.map((x) => (x.id === id ? p : x)),
    key,
  )
}

export function deletePieces(clipId: Id, ids: Id[]) {
  const c = current(clipId)
  if (!c) return
  write(
    clipId,
    c.clip.chop!.slices.filter((x) => !ids.includes(x.id)),
  )
}

/** Copies of pieces placed right after them. Returns the copies' ids. */
export function duplicatePieces(clipId: Id, ids: Id[]): Id[] {
  const c = current(clipId)
  if (!c) return []
  const lay = c.lay().filter((x) => ids.includes(x.id))
  if (!lay.length) return []
  const b = totalOf(lay)
  return pastePieces(clipId, copyOf(lay), b)
}

/** Pieces as a clipboard: positions relative to the first one (seconds). */
export type Copied = { slice: ChopSlice; rel: number }[]
export function copyOf(lay: Laid[]): Copied {
  const a = Math.min(...lay.map((x) => x.at))
  return lay.map((l) => ({ slice: strip(l), rel: l.at - a }))
}
export function pastePieces(clipId: Id, list: Copied, at: number): Id[] {
  const c = current(clipId)
  if (!c || !list.length) return []
  const fresh = list.map((x) => ({ ...x.slice, id: uid(), n: undefined, beat: secondsToBeats(at + x.rel, c.bpm) }))
  write(clipId, [...c.clip.chop!.slices, ...fresh])
  return fresh.map((x) => x.id)
}

/** Change pieces' own settings (color, pitch, gain …). */
export function setSlices(clipId: Id, ids: Id[], fn: (x: ChopSlice) => Partial<ChopSlice>, key?: string) {
  const c = current(clipId)
  if (!c) return
  write(
    clipId,
    c.clip.chop!.slices.map((x) => (ids.includes(x.id) ? { ...x, ...fn(x) } : x)),
    key,
  )
}

/** Two pieces can be joined when they sit back to back and continue each other in the source. */
export function canJoin(a: Laid | undefined, b: Laid | undefined) {
  if (!a || !b) return false
  const same = !!a.reverse === !!b.reverse && (a.pitch ?? 0) === (b.pitch ?? 0) && (a.gain ?? 0) === (b.gain ?? 0) && !!a.mute === !!b.mute
  if (!same || Math.abs(a.at + a.dur - b.at) > 2e-3) return false
  return a.reverse ? Math.abs(a.from - b.to) < 1e-3 : Math.abs(a.to - b.from) < 1e-3
}
/** Join a piece with the one right after it. Returns its id, or null when they can't be joined. */
export function joinNext(clipId: Id, id: Id): Id | null {
  const c = current(clipId)
  if (!c) return null
  const lay = c.lay()
  const a = lay.find((x) => x.id === id)
  const b = a && lay.filter((x) => x.id !== id && Math.abs(x.at - (a.at + a.dur)) < 2e-3)[0]
  if (!a || !b || !canJoin(a, b)) return null
  const merged: ChopSlice = a.reverse ? { ...strip(a), from: b.from } : { ...strip(a), to: b.to }
  write(
    clipId,
    lay.filter((x) => x.id !== b.id).map((x) => (x.id === id ? merged : strip(x))),
  )
  return id
}

/** Drag the cut between two pieces that touch: the left one ends later, the right one starts later. */
export function moveCut(clipId: Id, from: ChopSlice[], leftId: Id, rightId: Id, d: number, key?: string) {
  const c = current(clipId)
  if (!c) return
  const lay = c.lay(from)
  const l = lay.find((x) => x.id === leftId)
  const r = lay.find((x) => x.id === rightId)
  if (!l || !r) return
  const len = c.src.len
  // how far the cut may go, in played seconds
  const lo = Math.max(-(l.to - l.from - MIN) * l.lf, -(r.reverse ? len - r.to : r.from) * r.lf)
  const hi = Math.min((l.reverse ? l.from : len - l.to) * l.lf, (r.to - r.from - MIN) * r.lf)
  const dd = Math.max(lo, Math.min(hi, d))
  const ul = dd / l.lf
  const ur = dd / r.lf
  const nl: ChopSlice = l.reverse ? { ...strip(l), from: l.from - ul } : { ...strip(l), to: l.to + ul }
  const nr: ChopSlice = r.reverse ? { ...strip(r), to: r.to - ur, beat: secondsToBeats(r.at + dd, c.bpm) } : { ...strip(r), from: r.from + ur, beat: secondsToBeats(r.at + dd, c.bpm) }
  write(
    clipId,
    from.map((x) => (x.id === leftId ? nl : x.id === rightId ? nr : x)),
    key,
  )
}

/** Replace all pieces with these source parts laid end to end (numbered 1, 2, 3 …). */
export function slicePieces(clipId: Id, parts: { from: number; to: number }[]): Id[] {
  const c = current(clipId)
  if (!c || !parts.length) return []
  const b = base(c.s.project, c.arr, c.clip)
  if (!b) return []
  const lf = lengthFactor(combine(...b.patches), b.r.song.bpm, c.bpm)
  let at = 0
  const fresh = parts.map((p, i) => {
    const s: ChopSlice = { id: uid(), from: p.from, to: p.to, beat: secondsToBeats(at, c.bpm), n: i + 1 }
    at += (p.to - p.from) * lf
    return s
  })
  write(clipId, fresh)
  return fresh.map((x) => x.id)
}
