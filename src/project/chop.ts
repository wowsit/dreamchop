import { currentArrangement, useStore, type Arrangement, type ChopSlice, type Clip, type Id, type Project, type SoundPatch } from '../store'
import { beatsToSeconds, combine, lengthFactor, resolvePad, secondsToBeats, uid } from './sound'
import type { PlayEvent } from './events'

/**
 * Chopping a playlist clip: the clip plays pieces of its sound in any order. Only the clip changes,
 * never the pad. Slice from/to are seconds into the pad's sound as it is heard (source time);
 * "at" and "dur" below are played seconds from the clip's start.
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

/** The slices laid out one after another, in played seconds. */
export function layout(project: Project, arr: Arrangement, clip: Clip, slices = clip.chop?.slices ?? []): Laid[] {
  const b = base(project, arr, clip)
  if (!b) return []
  let at = 0
  return slices.map((s) => {
    const lf = lengthFactor(combine(...b.patches, slicePatch(s)), b.r.song.bpm, project.bpm)
    const dur = (s.to - s.from) * lf
    const o = { ...s, at, dur, lf }
    at += dur
    return o
  })
}
export const totalOf = (lay: Laid[]) => (lay.length ? lay[lay.length - 1].at + lay[lay.length - 1].dur : 0)
const strip = ({ at, dur, lf, ...s }: Laid): ChopSlice => (void at, void dur, void lf, s)

/** The source part of the song a slice plays. */
export function sliceCut(project: Project, arr: Arrangement, clip: Clip, s: ChopSlice) {
  const b = base(project, arr, clip)
  if (!b) return null
  const { cut } = b.r
  return { ...cut, start: b.rev ? cut.end - s.to : cut.start + s.from, end: b.rev ? cut.end - s.from : cut.start + s.to }
}

/** Play events of a chopped clip: one per slice that isn't muted. */
export function chopEvents(project: Project, arr: Arrangement, clip: Clip): PlayEvent[] {
  const b = base(project, arr, clip)
  if (!b || !clip.chop) return []
  const lay = layout(project, arr, clip)
  const end = beatsToSeconds(clip.length, project.bpm)
  const out: PlayEvent[] = []
  lay.forEach((s, i) => {
    if (s.mute) return
    const a = s.at - clip.offset
    if (a + s.dur <= 1e-4 || a >= end) return
    const off = Math.max(0, -a)
    const start = Math.max(0, a)
    const len = Math.min(s.dur - off, end - start)
    if (len <= 1e-4) return
    // The clip's fade in/out belong to its first and last piece only.
    const fades: SoundPatch = { ...(i > 0 ? { fadeIn: 0 } : {}), ...(i < lay.length - 1 ? { fadeOut: 0 } : {}) }
    out.push({
      trackId: clip.trackId,
      startBeat: clip.start + secondsToBeats(start, project.bpm),
      lengthBeats: secondsToBeats(len, project.bpm),
      offset: off,
      song: b.r.song,
      cut: sliceCut(project, arr, clip, s)!,
      sound: combine(...b.patches, slicePatch(s), fades),
    })
  })
  return out
}

// ---------- editing ----------
const findClip = (id: Id) => currentArrangement(st()).clips.find((c) => c.id === id)

/** Give a clip a chop (one slice: what it plays now). */
export function startChop(clipId: Id) {
  const s = st()
  const arr = currentArrangement(s)
  const clip = arr.clips.find((c) => c.id === clipId)
  if (!clip || clip.chop || clip.patternId) return
  const b = base(s.project, arr, clip)
  if (!b) return
  const lf = lengthFactor(combine(...b.patches), b.r.song.bpm, s.project.bpm)
  const len = b.r.cut.end - b.r.cut.start
  const from = Math.min(len, clip.offset / lf)
  const to = Math.min(len, from + beatsToSeconds(clip.length, s.project.bpm) / lf)
  if (to - from < 0.01) return
  s.update((p) => {
    const c = arrOf(p).clips.find((x) => x.id === clipId)
    if (c) c.chop = { slices: [{ id: uid(), from, to }], orig: { length: clip.length, offset: clip.offset } }
  }, `chop-start-${clipId}`)
}

/** Store new slices; the clip becomes as long as all of them. */
function write(clipId: Id, slices: ChopSlice[], key?: string) {
  const s = st()
  const arr = currentArrangement(s)
  const clip = arr.clips.find((c) => c.id === clipId)
  if (!clip?.chop) return
  const total = totalOf(layout(s.project, arr, clip, slices))
  s.update((p) => {
    const c = arrOf(p).clips.find((x) => x.id === clipId)
    if (!c?.chop) return
    c.chop.slices = slices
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

/** Cut slices at these played times. */
function splitAll(project: Project, arr: Arrangement, clip: Clip, slices: ChopSlice[], times: number[]): ChopSlice[] {
  let out = slices
  for (const t of times) {
    const next: ChopSlice[] = []
    for (const l of layout(project, arr, clip, out)) {
      const s = strip(l)
      if (t > l.at + 0.002 && t < l.at + l.dur - 0.002) {
        const src = (t - l.at) / l.lf
        if (!s.reverse) next.push({ ...s, to: s.from + src }, { ...s, id: uid(), from: s.from + src })
        else next.push({ ...s, from: s.to - src }, { ...s, id: uid(), to: s.to - src })
      } else next.push(s)
    }
    out = next
  }
  return out
}

export type Parts = { before: ChopSlice[]; inside: ChopSlice[]; after: ChopSlice[] }

/**
 * Change the range a…b (played seconds): it is cut out as its own slices, then fn gets the slices
 * before, inside and after it and returns the new list. Returns the ids fn marked as selected.
 */
export function editRange(clipId: Id, a: number, b: number, fn: (x: Parts) => { slices: ChopSlice[]; select?: Id[] }, key?: string): Id[] {
  const s = st()
  const arr = currentArrangement(s)
  const clip = findClip(clipId)
  if (!clip?.chop) return []
  const cut = splitAll(s.project, arr, clip, clip.chop.slices, [a, b])
  const re = layout(s.project, arr, clip, cut)
  const mid = (x: Laid) => x.at + x.dur / 2
  const parts: Parts = {
    before: re.filter((x) => mid(x) < a).map(strip),
    inside: re.filter((x) => mid(x) >= a && mid(x) <= b).map(strip),
    after: re.filter((x) => mid(x) > b).map(strip),
  }
  const r = fn(parts)
  write(clipId, r.slices, key)
  return r.select ?? parts.inside.map((x) => x.id)
}

/** Cut at a point (no range change). */
export function splitAtTime(clipId: Id, t: number) {
  const s = st()
  const clip = findClip(clipId)
  if (!clip?.chop) return
  write(clipId, splitAll(s.project, currentArrangement(s), clip, clip.chop.slices, [t]))
}

/** Change a slice's own settings (color, pitch, gain …). */
export function setSlices(clipId: Id, ids: Id[], patch: Partial<ChopSlice>, key?: string) {
  const clip = findClip(clipId)
  if (!clip?.chop) return
  write(
    clipId,
    clip.chop.slices.map((x) => (ids.includes(x.id) ? { ...x, ...patch } : x)),
    key,
  )
}

/** Move slices so they start at slot index (counted among the other slices). */
export function moveSlices(clipId: Id, ids: Id[], index: number) {
  const clip = findClip(clipId)
  if (!clip?.chop) return
  const moving = clip.chop.slices.filter((x) => ids.includes(x.id))
  const rest = clip.chop.slices.filter((x) => !ids.includes(x.id))
  rest.splice(Math.max(0, Math.min(rest.length, index)), 0, ...moving)
  write(clipId, rest)
}

/** Put copies of slices in at a played time. */
export function insertSlices(clipId: Id, t: number, list: ChopSlice[]): Id[] {
  const fresh = list.map((x) => ({ ...x, id: uid() }))
  editRange(clipId, t, t, ({ before, inside, after }) => ({ slices: [...before, ...inside, ...fresh, ...after] }))
  return fresh.map((x) => x.id)
}
