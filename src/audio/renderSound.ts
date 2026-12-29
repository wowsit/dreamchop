import type { Cut, SoundSettings } from '../project/types'
import { lengthFactor } from '../project/sound'
import { buildBuffer } from './engine'

/**
 * Turn a cut of a song + its combined settings into the buffer that plays.
 * Everything that changes the audio itself happens here (offline): slice, reverse,
 * fades, time-stretch, pitch-shift, formant, filters. Gain and pan are applied live.
 *
 * `rate` is the playbackRate to use when playing the returned buffer (tape-style repitch).
 *
 * Phase 1 stub: slice + fades + reverse; pitch via playbackRate. Phase 2 replaces the body.
 */
export async function renderSound(
  song: AudioBuffer,
  cut: Pick<Cut, 'start' | 'end'>,
  s: SoundSettings,
  songBpm: number | null,
  projectBpm: number,
): Promise<{ buffer: AudioBuffer; rate: number; seconds: number }> {
  const buffer = buildBuffer(song, cut.start, cut.end, s)
  const rate = Math.pow(2, s.pitch / 12)
  return { buffer, rate, seconds: (cut.end - cut.start) * lengthFactor(s, songBpm, projectBpm) }
}
