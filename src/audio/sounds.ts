import * as Tone from 'tone'
import type { MasterFx } from '../store'

type Effects = MasterFx

/**
 * The master: everything you hear and export goes through it.
 * Volume → safety limiter → speakers. (The old master effects are retired: effects live on
 * pads and clips now, and an unused reverb or widener would still cost CPU on every sample.)
 * Built fresh for live play and for export.
 */
export function makeMaster(fx: Effects) {
  const volume = new Tone.Volume(fx.volume)
  const limiter = new Tone.Limiter(-1)
  const meter = new Tone.Meter({ channelCount: 2, smoothing: 0.6 })
  volume.chain(limiter, Tone.getDestination())
  limiter.connect(meter)
  const apply = (e: Effects, ramp = 0.1) => volume.volume.linearRampTo(e.volume, ramp)
  return {
    input: volume,
    apply,
    /** Kept for callers: there are no master effects left to bypass. */
    setBypass: (_b: boolean) => {},
    /** Output level in dB per channel. */
    level: () => {
      const v = meter.getValue()
      return Array.isArray(v) ? (v as number[]) : [v as number, v as number]
    },
    ready: Promise.resolve(),
    dispose: () => [volume, limiter, meter].forEach((n) => n.dispose()),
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
