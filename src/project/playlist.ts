import { current } from 'immer'
import { currentArrangement, newTrack, useStore, type Arrangement, type Clip, type Draft, type FxSlot, type Id, type Project, type SoundPatch } from '../store'
import { secondsToBeats, snapBeat, uid } from './sound'

/** Everything that changes the playlist. All of it is undoable (goes through update). */

const arrOf = (p: Draft<Project>): Draft<Arrangement> => p.arrangements.find((a) => a.id === p.arrangementId) ?? p.arrangements[0]
const st = () => useStore.getState()
export const grid = () => st().options.grid
/** Snap to the playlist grid (grid < 0 = snapping off). */
export const snap = (beat: number) => (grid() >= 0 ? snapBeat(currentArrangement(st()), beat, grid()) : beat)

/** Place a pad on a track. Its length is the pad's sound length (in beats at the project tempo). */
export function addClip(songId: Id, pad: number, trackId: Id, beat: number, seconds: number, key?: string) {
  const id = uid()
  st().update((p) => {
    const arr = arrOf(p)
    const soundRef = uid()
    arr.clipSounds[soundRef] = {}
    arr.clips.push({ id, trackId, songId, pad, start: Math.max(0, beat), length: Math.max(0.0625, secondsToBeats(seconds, p.bpm)), offset: 0, soundRef })
  }, key)
  st().set({ selectedClips: [id] })
  return id
}

export function moveClips(ids: Id[], dBeat: number, trackShift: number, base: Clip[], key: string) {
  st().update((p) => {
    const arr = arrOf(p)
    const order = arr.tracks.map((t) => t.id)
    for (const c of arr.clips) {
      const from = base.find((b) => b.id === c.id)
      if (!from || !ids.includes(c.id)) continue
      c.start = Math.max(0, from.start + dBeat)
      const ti = order.indexOf(from.trackId) + trackShift
      c.trackId = order[Math.max(0, Math.min(order.length - 1, ti))]
    }
  }, key)
}

/** Change a clip's left or right edge. `maxLength` = how long its sound lasts (beats). */
export function resizeClip(id: Id, edge: 'left' | 'right', beat: number, base: Clip, maxLength: number, bpm: number, key: string) {
  st().update((p) => {
    const c = arrOf(p).clips.find((x) => x.id === id)
    if (!c) return
    const min = 0.0625
    if (edge === 'right') {
      const room = maxLength - secondsToBeats(base.offset, bpm)
      c.length = Math.max(min, Math.min(room, beat - base.start))
    } else {
      const end = base.start + base.length
      const offsetBeats = secondsToBeats(base.offset, bpm)
      const start = Math.max(base.start - offsetBeats, Math.min(end - min, beat), 0)
      const d = start - base.start
      c.start = start
      c.length = end - start
      c.offset = Math.max(0, base.offset + (d * 60) / bpm)
    }
  }, key)
}

export function deleteClips(ids: Id[]) {
  if (!ids.length) return
  st().update((p) => {
    const arr = arrOf(p)
    arr.clips = arr.clips.filter((c) => !ids.includes(c.id))
    pruneSounds(arr)
  })
  st().set({ selectedClips: [], editing: null })
}

/** Ctrl+B: copy the selection right after itself. Copies share their sound until "Make unique". */
export function duplicateClips(ids: Id[]) {
  const arr = currentArrangement(st())
  const sel = arr.clips.filter((c) => ids.includes(c.id))
  if (!sel.length) return
  const start = Math.min(...sel.map((c) => c.start))
  const end = Math.max(...sel.map((c) => c.start + c.length))
  const g = grid() === 0 ? 4 : grid()
  const shift = g > 0 ? Math.ceil((end - start) / g - 1e-6) * g : end - start
  const newIds: Id[] = []
  st().update((p) => {
    const a = arrOf(p)
    for (const c of sel) {
      const id = uid()
      newIds.push(id)
      a.clips.push({ ...c, id, start: c.start + shift })
    }
  })
  st().set({ selectedClips: newIds })
}

let clipboard: { clips: Clip[]; sounds: Record<Id, object> } | null = null
export function copyClips(ids: Id[]) {
  const arr = currentArrangement(st())
  const clips = arr.clips.filter((c) => ids.includes(c.id))
  if (!clips.length) return
  clipboard = { clips: structuredClone(clips), sounds: Object.fromEntries(clips.map((c) => [c.soundRef, structuredClone(arr.clipSounds[c.soundRef] ?? {})])) }
}
export const hasClipboard = () => !!clipboard?.clips.length
/** Paste at the playhead. Pasted clips get their own sound (they are not linked to the originals). */
export function pasteClips(atBeat: number) {
  if (!clipboard) return
  const first = Math.min(...clipboard.clips.map((c) => c.start))
  const newIds: Id[] = []
  const cb = clipboard
  st().update((p) => {
    const a = arrOf(p)
    const refs: Record<Id, Id> = {}
    for (const c of cb.clips) {
      refs[c.soundRef] ??= uid()
      a.clipSounds[refs[c.soundRef]] = structuredClone(cb.sounds[c.soundRef] ?? {})
      const id = uid()
      newIds.push(id)
      const trackId = a.tracks.some((t) => t.id === c.trackId) ? c.trackId : a.tracks[0].id
      a.clips.push({ ...c, id, trackId, start: atBeat + (c.start - first), soundRef: refs[c.soundRef] })
    }
  })
  st().set({ selectedClips: newIds })
}

/** Give clips their own copy of the sound, so editing them no longer changes their copies. */
export function makeUnique(ids: Id[]) {
  st().update((p) => {
    const a = arrOf(p)
    for (const c of a.clips) {
      if (!ids.includes(c.id)) continue
      const shared = a.clips.filter((x) => x.soundRef === c.soundRef).length > 1
      if (!shared) continue
      const ref = uid()
      // A draft can't go through structuredClone; take a plain snapshot first.
      const sound = a.clipSounds[c.soundRef]
      a.clipSounds[ref] = sound ? structuredClone(current(sound)) : {}
      c.soundRef = ref
    }
  })
}
export const linkedCount = (arr: Arrangement, clip: Clip) => arr.clips.filter((c) => c.soundRef === clip.soundRef).length

export function setClipProps(ids: Id[], props: Partial<Pick<Clip, 'name' | 'color'>>, key?: string) {
  st().update((p) => {
    for (const c of arrOf(p).clips) if (ids.includes(c.id)) Object.assign(c, props)
  }, key)
}

/** Change the clip-level sound (fades, gain, ...) of clips. Linked copies share it. */
export function setClipSound(ids: Id[], patch: SoundPatch, key?: string) {
  st().update((p) => {
    const a = arrOf(p)
    const refs = new Set(a.clips.filter((c) => ids.includes(c.id)).map((c) => c.soundRef))
    for (const ref of refs) a.clipSounds[ref] = { ...(a.clipSounds[ref] ?? {}), ...patch }
  }, key)
}

function pruneSounds(a: Draft<Arrangement>) {
  const used = new Set(a.clips.map((c) => c.soundRef))
  for (const k of Object.keys(a.clipSounds)) if (!used.has(k)) delete a.clipSounds[k]
}

// ---------- tracks ----------

export function addTrack() {
  st().update((p) => {
    const a = arrOf(p)
    a.tracks.push(newTrack(a.tracks.length + 1))
  })
}
export function removeTrack(id: Id) {
  st().update((p) => {
    const a = arrOf(p)
    if (a.tracks.length <= 1) return
    a.tracks = a.tracks.filter((t) => t.id !== id)
    a.clips = a.clips.filter((c) => c.trackId !== id)
    pruneSounds(a)
  })
}
export function setTrack(id: Id, patch: Partial<Arrangement['tracks'][number]>, key?: string) {
  st().update((p) => {
    const t = arrOf(p).tracks.find((x) => x.id === id)
    if (t) Object.assign(t, patch)
  }, key)
}

// ---------- markers and loop ----------

export function addMarker(beat: number, name?: string) {
  st().update((p) => {
    const a = arrOf(p)
    a.markers.push({ id: uid(), beat, name: name ?? `Marker ${a.markers.length + 1}` })
    a.markers.sort((x, y) => x.beat - y.beat)
  })
}
export function setMarker(id: Id, patch: { beat?: number; name?: string }, key?: string) {
  st().update((p) => {
    const a = arrOf(p)
    const m = a.markers.find((x) => x.id === id)
    if (m) Object.assign(m, patch)
    a.markers.sort((x, y) => x.beat - y.beat)
  }, key)
}
export function removeMarker(id: Id) {
  st().update((p) => {
    const a = arrOf(p)
    a.markers = a.markers.filter((m) => m.id !== id)
  })
}
export function setLoop(patch: Partial<Arrangement['loop']>, key?: string) {
  st().update((p) => {
    const a = arrOf(p)
    Object.assign(a.loop, patch)
    if (a.loop.end < a.loop.start) [a.loop.start, a.loop.end] = [a.loop.end, a.loop.start]
  }, key)
}

/** The end of the last clip, in beats. */
export const songEnd = (arr: Arrangement) => arr.clips.reduce((m, c) => Math.max(m, c.start + c.length), 0)

/** Drop a pattern in as one block, as long as the pattern. */
export function addPatternClip(patternId: Id, trackId: Id, beat: number) {
  const id = uid()
  st().update((p) => {
    const pat = p.patterns.find((x) => x.id === patternId)
    if (!pat) return
    const arr = arrOf(p)
    const soundRef = uid()
    arr.clipSounds[soundRef] = {}
    arr.clips.push({ id, trackId, songId: pat.bank, pad: 0, patternId, start: Math.max(0, beat), length: pat.length, offset: 0, soundRef })
  })
  st().set({ selectedClips: [id] })
  return id
}

// ---------- copying effects between clips ----------
let fxClipboard: FxSlot[] | null = null

/** Remember a clip's own effects (not the pad's or song's). */
export function copyClipFx(clipId: Id) {
  const arr = currentArrangement(st())
  const clip = arr.clips.find((c) => c.id === clipId)
  fxClipboard = clip ? JSON.parse(JSON.stringify(arr.clipSounds[clip.soundRef]?.fx ?? [])) : null
}
export const hasFxClipboard = () => !!fxClipboard?.length
export const clipHasFx = (arr: Arrangement, clip: Clip) => !!arr.clipSounds[clip.soundRef]?.fx?.length

/** Give these clips the copied effects (replacing their own). */
export function pasteClipFx(ids: Id[]) {
  const fx = fxClipboard
  if (!fx) return
  st().update((p) => {
    const arr = arrOf(p)
    for (const c of arr.clips) {
      if (!ids.includes(c.id)) continue
      arr.clipSounds[c.soundRef] ??= {}
      arr.clipSounds[c.soundRef].fx = fx.map((f) => ({ ...f, p: { ...f.p }, id: uid() }))
    }
  })
}

/**
 * Cut clips in two at a beat. The right part carries on where the left stopped (same sound, linked),
 * so playback sounds the same until you change one part. Returns the new right parts.
 */
export function splitClips(ids: Id[], beat: number): Id[] {
  const bpm = st().project.bpm
  const made: Id[] = []
  st().update((p) => {
    const a = arrOf(p)
    for (const c of [...a.clips]) {
      if (!ids.includes(c.id)) continue
      const at = beat - c.start
      if (at < 0.01 || at > c.length - 0.01) continue
      const id = uid()
      made.push(id)
      a.clips.push({ ...c, id, start: beat, length: c.length - at, offset: c.offset + (at * 60) / bpm })
      c.length = at
    }
  })
  return made
}
