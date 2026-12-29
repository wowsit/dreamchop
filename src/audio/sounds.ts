import * as Tone from 'tone'
import type { MasterFx } from '../store'

type Effects = MasterFx

/** Muffle 0..1 → low-pass cutoff from fully open (20 kHz) down to 400 Hz. */
const cutoff = (e: Effects) => 20000 * Math.pow(400 / 20000, e.muffle)

/** Master effects (Room, Tape, Muffle). Built fresh for live play and for WAV export. */
export function makeMaster(fx: Effects) {
  const filter = new Tone.Filter(20000, 'lowpass')
  const wobble = new Tone.Vibrato({ frequency: 0.7, depth: 0.12 })
  const warmth = new Tone.Distortion(0.3)
  const reverb = new Tone.Reverb({ decay: 4, preDelay: 0.02 })
  const limiter = new Tone.Limiter(-1)
  filter.chain(wobble, warmth, reverb, limiter, Tone.getDestination())

  const values = (e: Effects) => ({ cut: cutoff(e), wobble: e.tape, warmth: e.tape * 0.4, room: e.room * 0.55 })
  const apply = (e: Effects, ramp = 0.1) => {
    const v = values(e)
    filter.frequency.rampTo(v.cut, ramp)
    wobble.wet.rampTo(v.wobble, ramp)
    warmth.wet.rampTo(v.warmth, ramp)
    reverb.wet.rampTo(v.room, ramp)
  }
  const v = values(fx)
  filter.frequency.value = v.cut
  wobble.wet.value = v.wobble
  warmth.wet.value = v.warmth
  reverb.wet.value = v.room

  return {
    input: filter,
    apply,
    ready: reverb.ready,
    dispose: () => [filter, wobble, warmth, reverb, limiter].forEach((n) => n.dispose()),
  }
}

/** Copy one piece of the song into its own little buffer (optionally backwards). */
export function sliceBuffer(buf: AudioBuffer, start: number, end: number, reverse = false): AudioBuffer {
  const sr = buf.sampleRate
  const s = Math.max(0, Math.floor(start * sr))
  const e = Math.min(buf.length, Math.floor(end * sr))
  const len = Math.max(1, e - s)
  const out = new AudioBuffer({ length: len, numberOfChannels: buf.numberOfChannels, sampleRate: sr })
  const fade = Math.min(Math.floor(sr * 0.004), Math.floor(len / 4)) // tiny fades: no clicks
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const src = buf.getChannelData(c).subarray(s, e)
    const dst = out.getChannelData(c)
    dst.set(src)
    for (let i = 0; i < fade; i++) {
      dst[i] *= i / fade
      dst[len - 1 - i] *= i / fade
    }
    if (reverse) dst.reverse()
  }
  return out
}
