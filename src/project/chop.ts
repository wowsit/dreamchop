import { currentArrangement, useStore, type Arrangement, type ChopSlice, type Clip, type Id, type Project, type SoundPatch } from '../store'
import { SEAM, beatToBar, beatsPerBar, beatsToSeconds, combine, fxTail, lengthFactor, resolveClip, secondsToBeats, uid } from './sound'
import type { PlayEvent } from './events'
import type { Cut, FxSlot, Meter } from './types'
import { arrOf } from './util'

/**
 * Chopping a playlist clip: the clip plays pieces of its sound, each placed freely on a grid.
 * Only the clip changes, never the pad. Slice from/to are seconds into the pad's sound as it is
 * heard (source time); "beat" is where a piece starts; "at" and "dur" below are played seconds
 * from the clip's start.
 */

const st = () => useStore.getState()

export type Laid = ChopSlice & { at: number; dur: number; lf: number }

/** What a slice adds on top of the clip's sound. */
export const slicePatch = (s: ChopSlice): SoundPatch => ({ ...(s.reverse ? { reverse: true } : {}), ...(s.pitch ? { pitch: s.pitch } : {}), ...(s.gain ? { gain: s.gain } : {}), ...(s.stretch ? { stretch: s.stretch } : {}), ...(s.fx?.length ? { fx: s.fx } : {}) })

function base(project: Project, arr: Arrangement, clip: Clip) {
  const r = resolveClip(project, clip)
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

/** Does b go on in the sound exactly where a stops, right after it? */
const goesOn = (a: Laid, b: Laid) =>
  !!a.reverse === !!b.reverse && Math.abs(a.at + a.dur - b.at) < 2e-3 && (a.reverse ? Math.abs(a.from - b.to) < 1e-3 : Math.abs(a.to - b.from) < 1e-3)

/** What sounds: pieces that were only cut apart are one again, so an untouched cut can't be heard. */
function runs(lay: Laid[]): Laid[] {
  const out: Laid[] = []
  for (const s of lay.filter((x) => !x.mute).sort((a, b) => a.at - b.at)) {
    const i = out.findIndex((r) => canJoin(r, s))
    if (i < 0) out.push(s)
    else out[i] = { ...out[i], ...(s.reverse ? { from: s.from } : { to: s.to }), dur: s.at + s.dur - out[i].at }
  }
  return out
}

/**
 * Play events of a chopped clip: one per run of pieces that isn't muted. A piece that goes on where the
 * one before stops, but sounds different, fades in while that one fades out (not with seams = false).
 */
export function chopEvents(project: Project, arr: Arrangement, clip: Clip, seams = true): PlayEvent[] {
  const b = base(project, arr, clip)
  if (!b || !clip.chop) return []
  const lay = layout(project, arr, clip)
  const end = beatsToSeconds(clip.length, project.bpm)
  const first = Math.min(...lay.map((x) => x.at))
  const last = totalOf(lay)
  // Effects ring out past the clip's end too, unless the clip was made shorter than its pieces.
  const limit = end > last - clip.offset - 2e-3 ? Infinity : end
  const out: PlayEvent[] = []
  const play = runs(lay)
  const wet = (s: ChopSlice) => !!s.fx?.some((f) => f.on)
  for (const s of play) {
    const a = s.at - clip.offset
    if (a + s.dur <= 1e-4 || a >= end) continue
    const off = Math.max(0, -a)
    const start = Math.max(0, a)
    const next = seams && !wet(s) ? play.find((x) => x !== s && goesOn(s, x)) : undefined
    const after = seams && play.some((x) => x !== s && !wet(x) && goesOn(x, s))
    const over = next ? Math.min(SEAM, next.dur / 2) : 0
    const dry = Math.min(s.dur + over - off, end - start)
    if (dry <= 1e-4) continue
    // The clip's fade in/out belong to its first and last piece only.
    const fades: SoundPatch = { ...(s.at > first + 1e-4 ? { fadeIn: 0 } : {}), ...(s.at + s.dur < last - 1e-4 ? { fadeOut: 0 } : {}) }
    const sound = combine(...b.patches, slicePatch(s), fades)
    const tail = wet(s) && dry > s.dur - off - 1e-3 ? Math.max(0, Math.min(fxTail(sound.fx, project.bpm), limit - start - dry)) : 0
    out.push({
      trackId: clip.trackId,
      startBeat: clip.start + secondsToBeats(start, project.bpm),
      lengthBeats: secondsToBeats(dry + tail, project.bpm),
      offset: off,
      song: b.r.song,
      cut: sliceCut(project, arr, clip, s.reverse ? { ...s, from: s.from - over / s.lf } : { ...s, to: s.to + over / s.lf })!,
      sound,
      ...(after && !off ? { fadeIn: SEAM } : {}),
      ...(over ? { fadeOut: over } : {}),
      ...(tail ? { tail } : {}),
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

// ---------- fitting to the beat ----------
/** What a chopped clip counts in: its own choice, else the arrangement's where it starts. */
export function meterOf(arr: Arrangement, clip: Clip): Meter {
  const { num, den } = clip.chop?.meter ?? beatToBar(arr, clip.start).sig
  return { num, den }
}
export function setMeter(clipId: Id, meter: Meter) {
  st().update((p) => {
    const c = arrOf(p).clips.find((x) => x.id === clipId)
    if (c?.chop) c.chop.meter = meter
  })
}

/** The musical length closest to n beats: whole bars, or a simple part of a bar for something short. */
export function niceLength(n: number, bar: number): number {
  const whole = Math.max(1, Math.floor(n / bar)) * bar
  const all = [...[0.25, 0.5, 1, 2].filter((x) => x <= bar * 0.7), whole, whole + bar]
  const off = (x: number) => Math.abs(Math.log(x / n))
  return all.reduce((a, b) => (off(b) < off(a) ? b : a))
}

/** Where edges (beats, rising, all over 0) go so that the last one fills whole bars and the others land on quarter beats. */
export function fitEdges(edges: number[], bar: number): number[] {
  const last = edges[edges.length - 1]
  const end = niceLength(last, bar)
  const plain = edges.map((e) => (e / last) * end)
  let prev = 0
  const out = plain.map((e, i) => {
    if (i === plain.length - 1) return end
    const r = Math.round(e * 4) / 4
    // Too close to its neighbour for a grid line of its own: it keeps its distance.
    prev = r > prev + 1e-6 && r < end - 1e-6 ? r : Math.max(e, prev + e - (plain[i - 1] ?? 0))
    return prev
  })
  return out.every((e, i) => e > (out[i - 1] ?? 0) + 1e-6) ? out : plain
}

const stretched = (x: ChopSlice, by: number): number | undefined => {
  const s = (x.stretch ?? 1) * by
  return Math.abs(s - 1) < 1e-6 ? undefined : s
}

/**
 * What to stretch a piece by so that the song's beats become the project's: 16 beats of a 120 BPM song
 * count 18.7 in a project at 140. Never more than about 1.4 either way (half or double time). 1 when the
 * tempo isn't known, or when the piece was given a length on the grid already.
 */
function ownTempo(l: Laid, songBpm: number | null, bpm: number): number {
  const n = secondsToBeats(l.dur, bpm) * 4
  if (!songBpm || (l.stretch && Math.abs(n - Math.round(n)) < 0.02)) return 1
  const own = l.stretch ?? 1 // measured from the length it has by itself
  const g = Math.log2(((l.to - l.from) * songBpm * own) / (l.dur * bpm))
  return 2 ** (g - Math.round(g)) / own
}

/** Pieces with other lengths (by: times as long). A piece that touches the one before moves along; after a gap it stays, unless it is reached. */
function relength(lay: Laid[], by: Map<Id, number>): Laid[] {
  const done: { end: number; now: number }[] = []
  const out = new Map<Id, Laid>()
  for (const l of [...lay].sort((a, b) => a.at - b.at)) {
    const before = done.filter((d) => d.end <= l.at + 2e-3)
    const touching = before.filter((d) => d.end > l.at - 2e-3)
    const at = touching.length ? Math.max(...touching.map((d) => d.now)) : Math.max(l.at, ...before.map((d) => d.now))
    const k = by.get(l.id) ?? 1
    out.set(l.id, { ...l, at, dur: l.dur * k, lf: l.lf * k, stretch: stretched(l, k) })
    done.push({ end: l.at + l.dur, now: at + l.dur * k })
  }
  return lay.map((l) => out.get(l.id)!)
}
const placed = (lay: Laid[], bpm: number) => lay.map((l) => ({ ...strip(l), beat: secondsToBeats(l.at, bpm) }))

/** Stretch and move all pieces so that they start and end on the beat and together fill whole bars. Pitch stays. */
export function fitPieces(clipId: Id) {
  const c = current(clipId)
  if (!c) return
  const now = c.lay()
  const lay = relength(now, new Map(now.map((l) => [l.id, ownTempo(l, c.src.song.bpm, c.bpm)])))
  const edges: number[] = []
  for (const t of lay.flatMap((l) => [l.at, l.at + l.dur]).sort((a, b) => a - b)) if (t - (edges[edges.length - 1] ?? 0) > 2e-3) edges.push(t)
  if (!edges.length) return
  const to = fitEdges(
    edges.map((t) => secondsToBeats(t, c.bpm)),
    beatsPerBar({ bar: 0, ...meterOf(c.arr, c.clip) }),
  )
  const near = (t: number) => edges.reduce((a, _e, i) => (Math.abs(edges[i] - t) < Math.abs(edges[a] - t) ? i : a), 0)
  const map = (t: number) => (t <= 2e-3 ? 0 : to[near(t)])
  write(
    clipId,
    lay.map((l) => {
      const a = map(l.at)
      const len = map(l.at + l.dur) - a
      return len > 0 ? { ...strip(l), beat: a, stretch: stretched(l, beatsToSeconds(len, c.bpm) / l.dur) } : { ...strip(l), beat: a }
    }),
  )
}

/** Stretch only these pieces, each to the musical length closest to it. What comes after them moves along. */
export function fitEach(clipId: Id, ids: Id[]) {
  const c = current(clipId)
  if (!c) return
  const bar = beatsPerBar({ bar: 0, ...meterOf(c.arr, c.clip) })
  const lay = c.lay()
  const by = lay
    .filter((l) => ids.includes(l.id))
    .map((l): [Id, number] => [l.id, beatsToSeconds(niceLength(secondsToBeats(l.dur, c.bpm) * ownTempo(l, c.src.song.bpm, c.bpm), bar), c.bpm) / l.dur])
  write(clipId, placed(relength(lay, new Map(by)), c.bpm))
}

/** Make pieces last another number of beats (same pitch). What comes after them moves along. null: their own length. */
export function setPieceLength(clipId: Id, ids: Id[], fn: (beats: number) => number | null | undefined) {
  const c = current(clipId)
  if (!c) return
  const lay = c.lay()
  const by = new Map<Id, number>()
  for (const l of lay) {
    if (!ids.includes(l.id)) continue
    const want = fn(secondsToBeats(l.dur, c.bpm))
    if (want === null) by.set(l.id, 1 / (l.stretch ?? 1))
    else if (want) by.set(l.id, beatsToSeconds(want, c.bpm) / l.dur)
  }
  write(clipId, placed(relength(lay, by), c.bpm))
}

/** Change pieces' own settings (color, pitch, gain …). A fitted piece keeps its length when its pitch changes. */
export function setSlices(clipId: Id, ids: Id[], fn: (x: ChopSlice) => Partial<ChopSlice>, key?: string) {
  const c = current(clipId)
  if (!c) return
  write(
    clipId,
    c.clip.chop!.slices.map((x) => {
      if (!ids.includes(x.id)) return x
      const y = { ...x, ...fn(x) }
      if (x.stretch && y.stretch === x.stretch && y.pitch !== x.pitch) {
        const [a, b] = c.lay([x, y])
        y.stretch = stretched(y, a.lf / b.lf) ?? 1
      }
      return y
    }),
    key,
  )
}

/**
 * Change the effects of pieces the way the list shown (before) was changed (after). Each piece keeps
 * effects that only it has: what was added, changed or deleted happens on all of them.
 */
export function setPieceFx(clipId: Id, ids: Id[], before: FxSlot[], after: FxSlot[], key?: string) {
  const old = new Set(before.map((f) => f.id))
  const now = new Map(after.map((f) => [f.id, f]))
  setSlices(
    clipId,
    ids,
    (x) => {
      const own = x.fx ?? []
      const same = own.length === before.length && own.every((f) => old.has(f.id))
      const fx = same ? after : [...own.filter((f) => !old.has(f.id) || now.has(f.id)).map((f) => now.get(f.id) ?? f), ...after.filter((f) => !old.has(f.id))]
      return { fx: fx.length ? fx : undefined }
    },
    key,
  )
}

/** Two pieces that sit back to back, continue each other in the source and have the same settings: as if never cut. */
export function canJoin(a: Laid | undefined, b: Laid | undefined) {
  if (!a || !b) return false
  const same = !!a.reverse === !!b.reverse && (a.pitch ?? 0) === (b.pitch ?? 0) && (a.gain ?? 0) === (b.gain ?? 0) && Math.abs((a.stretch ?? 1) - (b.stretch ?? 1)) < 1e-3 && !!a.mute === !!b.mute
  if (!same || JSON.stringify(a.fx ?? []) !== JSON.stringify(b.fx ?? []) || Math.abs(a.at + a.dur - b.at) > 2e-3) return false
  return a.reverse ? Math.abs(a.from - b.to) < 1e-3 : Math.abs(a.to - b.from) < 1e-3
}
/** Pieces that are neighbours in the sound can become one, whatever their settings (the first one's count then). */
export const canFuse = (a: Laid, b: Laid) => Math.abs(a.to - b.from) < 1e-3 || (!!a.reverse && !!b.reverse && Math.abs(a.from - b.to) < 1e-3)
/** Join pieces that follow each other, as long as they are neighbours in the sound. Returns what the chosen ones became, or null when none could be joined. */
export function joinPieces(clipId: Id, ids: Id[]): Id[] | null {
  const c = current(clipId)
  if (!c) return null
  const lay = c.lay()
  const out: Laid[] = []
  for (const l of lay.filter((x) => ids.includes(x.id)).sort((a, b) => a.at - b.at)) {
    const a = out[out.length - 1]
    if (!a || !canFuse(a, l)) {
      out.push(l)
      continue
    }
    const from = Math.min(a.from, l.from)
    const to = Math.max(a.to, l.to)
    // Together as long as before, also when one of them was stretched more.
    const dur = a.dur + l.dur
    const k = dur / ((to - from) * a.lf)
    out[out.length - 1] = { ...a, from, to, dur, ...(Math.abs(k - 1) > 1e-3 ? { stretch: stretched(a, k), lf: a.lf * k } : {}) }
  }
  if (out.length === ids.length) return null
  const made = new Map(out.map((l) => [l.id, l]))
  write(
    clipId,
    placed(
      lay.filter((x) => !ids.includes(x.id) || made.has(x.id)).map((x) => made.get(x.id) ?? x),
      c.bpm,
    ),
  )
  return out.map((l) => l.id)
}
/** Join a piece with the one right after it. Returns its id, or null when they can't be joined. */
export function joinNext(clipId: Id, id: Id): Id | null {
  const lay = current(clipId)?.lay() ?? []
  const a = lay.find((x) => x.id === id)
  const b = a && lay.find((x) => x.id !== id && Math.abs(x.at - (a.at + a.dur)) < 2e-3 && canFuse(a, x))
  return b ? (joinPieces(clipId, [id, b.id])?.[0] ?? null) : null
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
