import * as Tone from 'tone'
import type { MasterFx } from '../store'

type Effects = MasterFx

/** Tone -1..0 → low-pass from fully open (20 kHz) down to 500 Hz. */
const cutoff = (e: Effects) => (e.tone < 0 ? 20000 * Math.pow(500 / 20000, -e.tone) : 20000)
/** Tone 0..+1 → up to +8 dB of extra highs. */
const air = (e: Effects) => Math.max(0, e.tone) * 8

/**
 * The master: everything you hear and export goes through it.
 * Tone → Tape → Glue → Width → Room → Volume → safety limiter → speakers.
 * Built fresh for live play and for export.
 */
export function makeMaster(fx: Effects) {
  const filter = new Tone.Filter({ frequency: 20000, type: 'lowpass', Q: 0.707 })
  const shelf = new Tone.Filter({ type: 'highshelf', frequency: 5000, gain: 0 })
  const wobble = new Tone.Vibrato({ frequency: 0.7, depth: 0.12 })
  const warmth = new Tone.Distortion(0.3)
  const glue = new Tone.Compressor({ threshold: -0.01, ratio: 1, attack: 0.03, release: 0.25, knee: 10 })
  const glueMakeup = new Tone.Gain(1)
  const widener = new Tone.StereoWidener(0.5)
  const reverb = new Tone.Reverb({ decay: 4, preDelay: 0.02 })
  const volume = new Tone.Volume(0)
  const limiter = new Tone.Limiter(-1)
  const meter = new Tone.Meter({ channelCount: 2, smoothing: 0.6 })
  filter.chain(shelf, wobble, warmth, glue, glueMakeup, widener, reverb, volume, limiter, Tone.getDestination())
  limiter.connect(meter)

  let bypassed = false
  const values = (e: Effects) => {
    // Master effects are retired (effects are on pads and clips); only the volume is used.
    void bypassed
    const off = true
    return {
      cut: off ? 20000 : cutoff(e),
      air: off ? 0 : air(e),
      wobble: off ? 0 : e.tape,
      warmth: off ? 0 : e.tape * 0.4,
      room: off ? 0 : e.room * 0.55,
      threshold: off ? -0.01 : Math.min(-0.01, -e.glue * 24),
      ratio: off ? 1 : 1 + e.glue * 3,
      makeup: off ? 1 : 1 + e.glue * 0.5,
      // StereoWidener: 0.5 = as is, 0 = mono, 1 = very wide.
      width: off ? 0.5 : Math.min(1, Math.max(0, e.width / 2)),
      volume: e.volume,
    }
  }
  let current = fx
  const apply = (e: Effects, ramp = 0.1) => {
    current = e
    const v = values(e)
    filter.frequency.linearRampTo(v.cut, ramp)
    shelf.gain.linearRampTo(v.air, ramp)
    wobble.wet.linearRampTo(v.wobble, ramp)
    warmth.wet.linearRampTo(v.warmth, ramp)
    reverb.wet.linearRampTo(v.room, ramp)
    glue.threshold.value = v.threshold
    glue.ratio.linearRampTo(v.ratio, ramp)
    glueMakeup.gain.linearRampTo(v.makeup, ramp)
    widener.width.linearRampTo(v.width, ramp)
    volume.volume.linearRampTo(v.volume, ramp)
  }
  apply(fx, 0.001)

  return {
    input: filter,
    apply,
    /** Hear the music without the master effects (volume stays). */
    setBypass: (b: boolean) => {
      bypassed = b
      apply(current)
    },
    /** Output level in dB per channel. */
    level: () => {
      const v = meter.getValue()
      return Array.isArray(v) ? (v as number[]) : [v as number, v as number]
    },
    ready: reverb.ready,
    dispose: () => [filter, shelf, wobble, warmth, glue, glueMakeup, widener, reverb, volume, limiter, meter].forEach((n) => n.dispose()),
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
