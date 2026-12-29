import type { Hit, Id, Pattern, Project, SoundPatch } from './types'
import { combine, resolvePad, secondsToBeats, soundSeconds } from './sound'

/** What a hit changes on top of its pad's sound (only what needs a render). */
export const hitPatch = (h: Hit): SoundPatch | undefined => (h.gain || h.pitch ? { gain: h.gain || undefined, pitch: h.pitch || undefined } : undefined)

/** Default edge fades: tiny, so a cut never clicks. */
export const FADE_IN = 0.002
export const FADE_OUT = 0.008

/** Length of a pad's sound in beats (with a hit's pitch, which can change the length in tape style). */
export function padBeats(project: Project, bank: Id, pad: number, pitch = 0): number {
  const r = resolvePad(project, bank, pad)
  if (!r) return 1
  return secondsToBeats(soundSeconds(r.cut.end - r.cut.start, combine(...r.patches, pitch ? { pitch } : undefined), r.song.bpm, project.bpm), project.bpm)
}

/** Beats until the same pad hits again (going round the loop), or Infinity. */
export function gapToNext(p: Pattern, h: Hit): number {
  let best = Infinity
  for (const x of p.hits) {
    if (x.pad !== h.pad || x.id === h.id) continue
    const d = p.length > 0 ? ((x.beat - h.beat + p.length) % p.length) || p.length : x.beat - h.beat
    if (d > 1e-6 && d < best) best = d
  }
  return p.length > 0 ? Math.min(best, p.length) : best
}

/** How long a hit really plays, in beats: its own length, what is left of the sound, or the pad's next hit. */
export function hitBeats(project: Project, p: Pattern, h: Hit): number {
  const left = padBeats(project, p.bank, h.pad, h.pitch) - secondsToBeats(h.trim ?? 0, project.bpm)
  return Math.max(0.01, Math.min(h.length ?? Infinity, left, gapToNext(p, h)))
}
