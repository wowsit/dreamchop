import { chopEvents } from './chop'
import { ducksFor, type Duck } from './duck'
import type { Arrangement, Clip, Cut, Id, Project, Song, SoundSettings } from './types'
import { SEAM, beatsToSeconds, combine, resolveClip, resolvePad, secondsToBeats } from './sound'
import { extendCut, hitPatch } from './hits'
import { playsInBlock } from './piano'

/** One sound to play: what playback and export schedule. Positions in beats, offset in played seconds. tail: how much of its length (seconds) is effects ringing out. */
export type PlayEvent = { pad?: number; trackId: Id; startBeat: number; lengthBeats: number; offset: number; song: Song; cut: Cut; sound: SoundSettings; fadeIn?: number; fadeOut?: number; tail?: number; duck?: Duck[] }

/** Was this one clip that was only split? Then b goes on in the sound exactly where a stops. */
function goesOn(project: Project, arr: Arrangement, a: Clip, b: Clip): boolean {
  if (a.id === b.id || a.trackId !== b.trackId || a.songId !== b.songId || a.pad !== b.pad || a.patternId !== b.patternId) return false
  if (Math.abs(a.start + a.length - b.start) > 1e-4 || Math.abs(a.offset + beatsToSeconds(a.length, project.bpm) - b.offset) > 1e-3) return false
  const rest = (c: Clip) => JSON.stringify([arr.clipSounds[c.soundRef] ?? {}, c.own, c.chop?.slices])
  return rest(a) === rest(b)
}

/** What a clip plays. */
export function clipEvents(project: Project, arr: Arrangement, clip: Clip): PlayEvent[] {
  const evs = seamless(project, arr, clip)
  if (!project.songs.some((s) => s.bass)) return evs
  return evs.map((e) => {
    const duck = ducksFor(project, arr, e)
    return duck ? { ...e, duck } : e
  })
}

/** Where a clip was only split from its neighbour, the two fade into each other so that the cut isn't heard. */
function seamless(project: Project, arr: Arrangement, clip: Clip): PlayEvent[] {
  const evs = eventsOf(project, arr, clip)
  const before = arr.clips.some((c) => goesOn(project, arr, c, clip))
  const after = arr.clips.some((c) => goesOn(project, arr, clip, c))
  if (!before && !after) return evs
  const end = clip.start + clip.length
  for (const e of evs) {
    if (before && e.offset > 1e-4 && e.startBeat < clip.start + 1e-4) e.fadeIn = SEAM
    if (after && !e.tail && Math.abs(e.startBeat + e.lengthBeats - end) < 1e-4) {
      e.lengthBeats += secondsToBeats(SEAM, project.bpm)
      e.fadeOut = SEAM
    }
  }
  return evs
}

/**
 * A plain clip is one event. A pattern block is one event per hit, repeating the pattern across the block.
 * Muted hits never play. A hit with a chance is rolled once per repetition of the pattern, with a roll
 * seeded by the block's id, the repetition number and the hit's id (see playsInBlock). Playback renders
 * these events ahead and export renders the same ones, so both hear the same notes; every replay does too.
 * Changing the chance, or moving the block's left edge across a repetition, rolls the dice again.
 */
function eventsOf(project: Project, arr: Arrangement, clip: Clip): PlayEvent[] {
  const patch = arr.clipSounds[clip.soundRef]
  if (clip.patternId) {
    const pat = project.patterns.find((x) => x.id === clip.patternId)
    if (!pat || pat.length <= 0) return []
    const offBeats = secondsToBeats(clip.offset, project.bpm)
    const out: PlayEvent[] = []
    const reps = Math.ceil((clip.length + offBeats) / pat.length) + 1
    // A hit that started before the block's start (it was split or trimmed) and still rings: only the
    // latest one per pad, the earlier ones would be cut by it anyway.
    // Which hits cut each other: the same pad, or on a piano take the same note of it.
    const vk = (h: { pad: number; pitch?: number }) => (pat.piano ? `${h.pad}|${h.pitch ?? 0}` : String(h.pad))
    const keyOf = new Map<PlayEvent, string>()
    const ringing = new Map<string, { h: (typeof pat.hits)[number]; t: number }>()
    for (let k = 0; k < reps; k++) {
      for (const h of pat.hits) {
        if (!playsInBlock(h, clip.id, k)) continue
        const t = k * pat.length + h.beat - offBeats
        if (t < -1e-6) {
          if (h.length === undefined || t + h.length > 1e-6) {
            const cur = ringing.get(vk(h))
            if (!cur || t > cur.t) ringing.set(vk(h), { h, t })
          }
          continue
        }
        if (t >= clip.length - 1e-6) continue
        const r = resolvePad(project, pat.bank, h.pad)
        if (!r) continue
        const ev: PlayEvent = {
          pad: h.pad,
          trackId: clip.trackId,
          startBeat: clip.start + Math.max(0, t),
          lengthBeats: Math.min(clip.length - t, h.length ?? Infinity),
          offset: h.trim ?? 0,
          song: r.song,
          cut: extendCut(r.cut, h.ext, r.song),
          sound: combine(...r.patches, patch, hitPatch(h)),
          fadeIn: h.fadeIn,
          fadeOut: h.fadeOut,
        }
        keyOf.set(ev, vk(h))
        out.push(ev)
      }
    }
    for (const { h, t } of ringing.values()) {
      // The same pad hits right at the start: that cuts the ringing one anyway.
      if (out.some((e) => keyOf.get(e) === vk(h) && e.startBeat <= clip.start + 1e-6)) continue
      const r = resolvePad(project, pat.bank, h.pad)
      if (!r) continue
      const ev: PlayEvent = {
        pad: h.pad,
        trackId: clip.trackId,
        startBeat: clip.start,
        lengthBeats: Math.min(clip.length, (h.length ?? Infinity) + t),
        offset: (h.trim ?? 0) + (-t * 60) / project.bpm,
        song: r.song,
        cut: extendCut(r.cut, h.ext, r.song),
        sound: combine(...r.patches, patch, hitPatch(h)),
        fadeIn: 0,
        fadeOut: h.fadeOut,
      }
      keyOf.set(ev, vk(h))
      out.push(ev)
    }
    // Like a beat machine: a new hit of a pad cuts that pad's previous hit.
    const byPad = new Map<string, PlayEvent[]>()
    for (const e of out) byPad.set(keyOf.get(e)!, [...(byPad.get(keyOf.get(e)!) ?? []), e])
    for (const list of byPad.values()) {
      list.sort((a, b) => a.startBeat - b.startBeat)
      for (let i = 0; i + 1 < list.length; i++) list[i].lengthBeats = Math.min(list[i].lengthBeats, list[i + 1].startBeat - list[i].startBeat)
    }
    return out
  }
  if (clip.chop) return chopEvents(project, arr, clip)
  const r = resolveClip(project, clip)
  if (!r) return []
  // A bassline repeats as far as its clip is stretched, like a take.
  if (r.song.bass) {
    const length = r.song.bass.length
    const off = secondsToBeats(clip.offset, project.bpm)
    const out: PlayEvent[] = []
    for (let t = -(off % length); t < clip.length - 1e-6; t += length) {
      const from = Math.max(0, t)
      const lengthBeats = Math.min(t + length, clip.length) - from
      if (lengthBeats > 1e-6) out.push({ pad: clip.pad, trackId: clip.trackId, startBeat: clip.start + from, lengthBeats, offset: beatsToSeconds(from - t, project.bpm), song: r.song, cut: r.cut, sound: combine(...r.patches, patch) })
    }
    return out
  }
  return [{ trackId: clip.trackId, startBeat: clip.start, lengthBeats: clip.length, offset: clip.offset, song: r.song, cut: r.cut, sound: combine(...r.patches, patch) }]
}

export const arrangementEvents = (project: Project, arr: Arrangement) => arr.clips.flatMap((c) => clipEvents(project, arr, c))
