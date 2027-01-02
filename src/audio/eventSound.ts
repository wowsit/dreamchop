import type { PlayEvent } from '../project/events'
import { duckLevel, type Duck } from '../project/duck'
import type { SoundSettings } from '../project/types'
import { useStore } from '../store'
import { renderSound, type Rendered } from './renderSound'

/** Nothing to change: the audio plays as it is. */
const plain = (s: SoundSettings) => !s.pitch && s.stretch === 1 && !s.formant && !s.reverse && !s.fadeIn && !s.fadeOut && s.lowCut <= 0 && s.highCut <= 0 && !s.fx.length

/** The sound of one event, ready to play: playback, export and the Bass window all use this. */
export async function renderEvent(ev: PlayEvent): Promise<Rendered | null> {
  const { media, project } = useStore.getState()
  const m = media[ev.song.id]
  if (!m) return null
  // A bassline is made in one go already. Cutting it again would only store it once more for every turn of a knob.
  const r =
    ev.song.bass && !ev.cut.joined && plain(ev.sound)
      ? { buffer: m.buffer, rate: 1, seconds: m.buffer.duration }
      : await renderSound(m.buffer, ev.cut, ev.sound, ev.song.bpm, project.bpm)
  return ev.duck ? { ...r, buffer: ducked(r, ev.duck, ev.offset) } : r
}

const made = new WeakMap<AudioBuffer, Map<string, AudioBuffer>>()
/** The sound with its dips on the kicks in it. */
function ducked({ buffer, rate }: Rendered, ducks: Duck[], offset: number): AudioBuffer {
  let all = made.get(buffer)
  if (!all) made.set(buffer, (all = new Map()))
  const key = JSON.stringify([ducks, offset, rate])
  const hit = all.get(key)
  if (hit) return hit
  const sr = buffer.sampleRate
  const out = new AudioBuffer({ length: buffer.length, numberOfChannels: buffer.numberOfChannels, sampleRate: sr })
  const chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => {
    const d = out.getChannelData(c)
    d.set(buffer.getChannelData(c))
    return d
  })
  // Only around the kicks. The level is worked out every 16 samples and drawn straight in between.
  const B = 16
  const spans = ducks.flatMap((d) => d.at.map((k) => [k - 0.01, k + d.time + 0.01])).sort((a, b) => a[0] - b[0])
  let done = 0
  for (const [a, b] of spans) {
    const from = Math.max(done, Math.floor(((a + offset) * rate * sr) / B) * B)
    const to = Math.min(buffer.length, Math.ceil(((b + offset) * rate * sr) / B) * B)
    for (let i = from; i < to; i += B) {
      const g0 = duckLevel(ducks, i / sr / rate - offset)
      const g1 = duckLevel(ducks, (i + B) / sr / rate - offset)
      for (const d of chans) for (let j = 0; j < B && i + j < d.length; j++) d[i + j] *= g0 + ((g1 - g0) * j) / B
    }
    done = Math.max(done, to)
  }
  if (all.size >= 12) all.delete(all.keys().next().value as string)
  all.set(key, out)
  return out
}
