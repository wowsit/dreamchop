import type { Arrangement, Clip, Cut, Id, Project, Song, SoundSettings } from './types'
import { combine, resolvePad, secondsToBeats } from './sound'

/** One sound to play: what playback and export schedule. Positions in beats, offset in played seconds. */
export type PlayEvent = { trackId: Id; startBeat: number; lengthBeats: number; offset: number; song: Song; cut: Cut; sound: SoundSettings }

/** A plain clip is one event. A pattern block is one event per hit, repeating the pattern across the block. */
export function clipEvents(project: Project, arr: Arrangement, clip: Clip): PlayEvent[] {
  const patch = arr.clipSounds[clip.soundRef]
  if (clip.patternId) {
    const pat = project.patterns.find((x) => x.id === clip.patternId)
    if (!pat || pat.length <= 0) return []
    const offBeats = secondsToBeats(clip.offset, project.bpm)
    const out: PlayEvent[] = []
    const reps = Math.ceil((clip.length + offBeats) / pat.length) + 1
    for (let k = 0; k < reps; k++) {
      for (const h of pat.hits) {
        const t = k * pat.length + h.beat - offBeats
        if (t < -1e-6 || t >= clip.length - 1e-6) continue
        const r = resolvePad(project, pat.bank, h.pad)
        if (!r) continue
        out.push({
          trackId: clip.trackId,
          startBeat: clip.start + Math.max(0, t),
          lengthBeats: Math.min(clip.length - t, h.length ?? Infinity),
          offset: 0,
          song: r.song,
          cut: r.cut,
          sound: combine(...r.patches, patch),
        })
      }
    }
    return out
  }
  const r = resolvePad(project, clip.songId, clip.pad)
  if (!r) return []
  return [{ trackId: clip.trackId, startBeat: clip.start, lengthBeats: clip.length, offset: clip.offset, song: r.song, cut: r.cut, sound: combine(...r.patches, patch) }]
}

export const arrangementEvents = (project: Project, arr: Arrangement) => arr.clips.flatMap((c) => clipEvents(project, arr, c))
