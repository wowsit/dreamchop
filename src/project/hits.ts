import type { Cut, Hit, Id, Pattern, Project, Song, SoundPatch } from './types'
import { combine, lengthFactor, resolvePad, secondsToBeats, soundSeconds } from './sound'

/** What a hit changes on top of its pad's sound (only what needs a render). */
export const hitPatch = (h: Hit): SoundPatch | undefined => (h.gain || h.pitch ? { gain: h.gain || undefined, pitch: h.pitch || undefined } : undefined)

/** Default edge fades: tiny, so a cut never clicks. */
export const FADE_IN = 0.002
export const FADE_OUT = 0.008

/** Length of a pad's sound in beats (with a hit's pitch, which can change the length in tape style). */
export function padBeats(project: Project, bank: Id, pad: number, pitch = 0, ext = 0): number {
  const r = resolvePad(project, bank, pad)
  if (!r) return 1
  const cut = extendCut(r.cut, ext, r.song)
  return secondsToBeats(soundSeconds(cut.end - cut.start, combine(...r.patches, pitch ? { pitch } : undefined), r.song.bpm, project.bpm), project.bpm)
}

/** The pad's part of the song, made longer by ext seconds of what comes after it (or before, if reversed). */
export function extendCut<C extends Pick<Cut, 'start' | 'end'>>(cut: C, ext: number | undefined, song: Song, reverse = !!(cut as Partial<Cut>).sound?.reverse): C {
  if (!ext) return cut
  return reverse ? { ...cut, start: Math.max(0, cut.start - ext) } : { ...cut, end: Math.min((cut as Partial<Cut>).joined?.length ?? song.duration, cut.end + ext) }
}

/** Seconds of song needed to make a hit play `beats` long, past the pad's own end (0 if it fits). */
export function extFor(project: Project, bank: Id, h: Hit, beats: number): number {
  const r = resolvePad(project, bank, h.pad)
  if (!r) return 0
  const base = padBeats(project, bank, h.pad, h.pitch) - secondsToBeats(h.trim ?? 0, project.bpm)
  if (beats <= base + 1e-6) return 0
  const lf = lengthFactor(combine(...r.patches, h.pitch ? { pitch: h.pitch } : undefined), r.song.bpm, project.bpm)
  const room = r.cut.sound?.reverse ? r.cut.start : (r.cut.joined?.length ?? r.song.duration) - r.cut.end
  const need = ((beats - base) * 60) / project.bpm / lf
  return Math.min(room, Math.ceil(need / 0.05) * 0.05)
}

/** Beats until the same pad hits again (going round the loop), or Infinity. */
export function gapToNext(p: Pattern, h: Hit): number {
  let best = Infinity
  for (const x of p.hits) {
    if (x.pad !== h.pad || x.id === h.id || x.mute) continue // a muted note doesn't cut anything
    if (p.piano && (x.pitch ?? 0) !== (h.pitch ?? 0)) continue // piano notes only cut the same note
    const d = p.length > 0 ? ((x.beat - h.beat + p.length) % p.length) || p.length : x.beat - h.beat
    if (d > 1e-6 && d < best) best = d
  }
  return p.length > 0 ? Math.min(best, p.length) : best
}

/** How long a hit really plays, in beats: its own length, what is left of the sound, or the pad's next hit. */
export function hitBeats(project: Project, p: Pattern, h: Hit): number {
  const left = padBeats(project, p.bank, h.pad, h.pitch, h.ext) - secondsToBeats(h.trim ?? 0, project.bpm)
  return Math.max(0.01, Math.min(h.length ?? Infinity, left, gapToNext(p, h)))
}
