import { openSong } from './open'
import { clone } from './util'
import type { FxSlot, Joined, JoinedPart } from './types'
import { chopEvents } from './chop'
import { KIT_ID, SONG_COLORS, currentArrangement, useStore, type Clip, type Cut, type Id, type SoundPatch } from '../store'
import { combine, lengthFactor, resolveClip, resolvePad, uid } from './sound'

/**
 * Making pads from other things: a playlist clip becomes a pad (the part of the song it plays, with
 * its sound), a pad is copied onto an empty pad, and a song is copied to chop it again from scratch.
 */

const st = () => useStore.getState()

/** One sound patch that does what the two do together (only the fields either of them sets). */
function mergePatch(a: SoundPatch, b: SoundPatch | undefined): SoundPatch {
  if (!b) return clone(a)
  const all = combine(a, b)
  const out: Record<string, unknown> = {}
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = all[k as keyof typeof all]
  return clone(out) as SoundPatch
}

/**
 * What a chopped clip plays, laid out as pieces in the time of its pad's sound (so the pad's and the
 * clip's own settings, put on top, give what the clip sounds like). Null when it plays nothing.
 * asHeard: the pieces already run the way they are heard, so the pad must not turn them round again.
 */
function joinedFrom(clip: Clip): { cut: Pick<Cut, 'start' | 'end' | 'joined'>; asHeard: boolean } | null {
  const s = st()
  const arr = currentArrangement(s)
  const r = resolveClip(s.project, clip)
  if (!r) return null
  const bpm = s.project.bpm
  const whole = combine(...r.patches, arr.clipSounds[clip.soundRef])
  const lf = lengthFactor(whole, r.song.bpm, bpm)
  let length = (clip.length * 60) / bpm / lf
  const parts: JoinedPart[] = []
  const evs = chopEvents(s.project, arr, clip, false).sort((a, b) => a.startBeat - b.startBeat)
  for (const ev of evs) {
    const own = lengthFactor(ev.sound, r.song.bpm, bpm)
    const off = ev.offset / own
    const tail = ev.tail ?? 0
    const played = (ev.lengthBeats * 60) / bpm - tail
    const take = played / own
    const from = ev.sound.reverse ? ev.cut.end - off - take : ev.cut.start + off
    const p: JoinedPart = {
      from,
      to: from + take,
      at: ((ev.startBeat - clip.start) * 60) / bpm / lf,
      len: played / lf,
      reverse: ev.sound.reverse,
      gain: ev.sound.gain - whole.gain,
      pitch: ev.sound.pitch - whole.pitch,
      tape: ev.sound.repitch,
    }
    const longer = ev.sound.stretch / whole.stretch
    if (Math.abs(longer - 1) > 1e-6) p.stretch = longer
    const fx = ev.sound.fx.slice(whole.fx.length) as FxSlot[]
    if (fx.length) {
      p.fx = clone(fx)
      length = Math.max(length, p.at + p.len + tail / lf)
    }
    // Neighbours that simply continue each other are one piece.
    const l = parts[parts.length - 1]
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-4
    if (l && !l.fx && !p.fx && l.reverse === p.reverse && l.gain === p.gain && l.pitch === p.pitch && near(l.stretch ?? 1, p.stretch ?? 1) && near(l.at + l.len, p.at) && near(p.reverse ? l.from : l.to, p.reverse ? p.to : p.from)) {
      if (p.reverse) l.from = p.from
      else l.to = p.to
      l.len += p.len
    } else parts.push(p)
  }
  if (!parts.length || length <= 0.01) return null
  // The pad is reversed as a whole afterwards: lay the pieces out the other way round.
  // Not with effects: an echo would then run backwards.
  const asHeard = whole.reverse && parts.some((p) => p.fx)
  if (whole.reverse && !asHeard)
    for (const p of parts) {
      p.at = Math.max(0, length - p.at - p.len)
      p.reverse = !p.reverse
    }
  const of = r.cut.joined
  const one = parts[0]
  if (parts.length === 1 && !one.reverse && !one.gain && !one.pitch && !one.stretch && !one.fx && Math.abs(one.len - length) < 1e-3) return { cut: { start: one.from, end: one.to, ...(of ? { joined: of } : {}) }, asHeard: false }
  const joined: Joined = { parts, length, ...(of ? { of } : {}) }
  return { cut: { start: 0, end: length, joined }, asHeard }
}

/** The part of the song a clip plays, as a pad. Take blocks can't be pads (null). */
export function cutFromClip(clip: Clip): { songId: Id; cut: Cut; srcPad: number } | null {
  if (clip.patternId) return null
  const s = st()
  const r = resolveClip(s.project, clip)
  if (!r) return null
  const arr = currentArrangement(s)
  const patch = arr.clipSounds[clip.soundRef]
  const sound = combine(...r.patches, patch)
  const kp = clip.songId === KIT_ID && !clip.own ? s.project.kit.pads[clip.pad] : null
  const pad = { songId: r.song.id, srcPad: kp ? kp.pad : clip.pad }
  const own = { name: clip.name ?? r.cut.name, sound: mergePatch(r.cut.sound, patch) }
  if (clip.chop) {
    const j = joinedFrom(clip)
    if (j?.asHeard) own.sound = { ...own.sound, reverse: !own.sound.reverse }
    return j && { ...pad, cut: { ...j.cut, ...own } }
  }
  const lf = lengthFactor(sound, r.song.bpm, s.project.bpm)
  const from = clip.offset / lf
  const len = Math.min((clip.length * 60) / s.project.bpm / lf, r.cut.end - r.cut.start - from)
  if (len <= 0.01) return null
  const reversed = sound.reverse
  const start = reversed ? r.cut.end - from - len : r.cut.start + from
  return { ...pad, cut: { start, end: start + len, ...own, ...(r.cut.joined ? { joined: r.cut.joined } : {}) } }
}

/** Can a clip go on this bank's pads? A song's pads only hold that song; the Kit holds any song. */
export function clipFitsBank(clip: Clip, bank: Id): boolean {
  const c = cutFromClip(clip)
  return !!c && (bank === KIT_ID || c.songId === bank)
}

/** Put a clip on an empty pad. */
export function padFromClip(clip: Clip, bank: Id, slot: number): boolean {
  const c = cutFromClip(clip)
  if (!c || (bank !== KIT_ID && c.songId !== bank)) return false
  st().update((p) => {
    if (bank === KIT_ID) p.kit.pads[slot] = { songId: c.songId, pad: c.srcPad, linked: false, cut: c.cut }
    else {
      const song = p.songs.find((x) => x.id === bank)
      if (song) song.pads[slot] = c.cut
    }
  })
  st().set({ selectedPad: slot })
  return true
}

/** Copy a pad onto another (empty) pad of the same bank. A Kit copy is its own pad (unlinked). */
export function copyPad(bank: Id, from: number, to: number) {
  if (from === to) return
  const s = st()
  if (bank === KIT_ID) {
    const r = resolvePad(s.project, KIT_ID, from)
    const kp = s.project.kit.pads[from]
    if (!r || !kp) return
    st().update((p) => {
      p.kit.pads[to] = { songId: kp.songId, pad: kp.pad, linked: false, cut: clone(r.cut) }
    })
  } else {
    const cut = s.project.songs.find((x) => x.id === bank)?.pads[from]
    if (!cut) return
    st().update((p) => {
      const song = p.songs.find((x) => x.id === bank)
      if (song) song.pads[to] = clone(cut)
    })
  }
  st().set({ selectedPad: to })
}

/** A second copy of a song (same audio) with empty pads, to chop it a different way. */
export function copySong(id: Id): Id | null {
  const s = st()
  const song = s.project.songs.find((x) => x.id === id)
  const media = s.media[id]
  if (!song || !media) return null
  const nid = uid()
  st().update((p) => {
    p.songs.push({
      ...clone(song),
      id: nid,
      name: `${song.name} (2)`,
      color: SONG_COLORS[p.songs.length % SONG_COLORS.length],
      sound: {},
      pads: song.drums ? clone(song.pads) : song.pads.map(() => null),
      sectionCuts: [],
    })
  })
  st().set({ media: { ...st().media, [nid]: media } })
  openSong(nid)
  return nid
}
