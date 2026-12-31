import { fftComplex, getFft } from '../audio/onsets'
import type { Stereo } from './demucs'

/**
 * Cleans separated stems. What is left of the other instruments in a stem is quiet and sits
 * where another stem is loud, so:
 * 1. every frequency is turned down where the other stems are much louder than this one, and
 * 2. a stem that only has leftovers in it (no singing, for example) fades to silence there.
 */
export type Clean = 'off' | 'light' | 'strong'
type Setting = {
  /** How much the other stems count: higher takes away more. */
  others: number
  /** The most a frequency is turned down (gain). */
  floor: number
  /** Leftovers only: this far below the stem's own loud parts, and below the whole song (dB). */
  own: number
  song: number
}
export const SETTINGS: Record<Exclude<Clean, 'off'>, Setting> = {
  light: { others: 0.003, floor: 0.05, own: -45, song: -32 },
  strong: { others: 0.1, floor: 0, own: -36, song: -24 },
}

const N = 2048
const HOP = N / 4

/** Cleans the stems at `which` (all without it). The others are only listened to. */
export function cleanStems(stems: Stereo[], amount: Exclude<Clean, 'off'>, which = stems.map((_, i) => i), onProgress?: (done: number) => void): Stereo[] {
  const set = SETTINGS[amount]
  const length = stems[0][0].length
  const f = getFft(N)
  const frames = Math.ceil(length / HOP) + 3
  const gates = gateCurves(stems, frames, set)
  const out = which.map((): Stereo => [new Float32Array(length), new Float32Array(length)])

  // The loudness of a frequency is averaged over three frames, so three are kept at a time.
  const slots = [0, 1, 2].map(() => stems.map(() => ({ re: new Float32Array(N), im: new Float32Array(N), power: new Float32Array(N / 2 + 1) })))
  const read = (t: number) => {
    const slot = slots[(t + 3) % 3]
    const start = (t - 3) * HOP
    stems.forEach(([l, r], s) => {
      const { re, im, power } = slot[s]
      for (let i = 0; i < N; i++) {
        const at = start + i
        const on = at >= 0 && at < length
        re[i] = on ? l[at] * f.win[i] : 0
        im[i] = on ? r[at] * f.win[i] : 0
      }
      fftComplex(f, re, im)
      for (let b = 0; b <= N / 2; b++) {
        const m = (N - b) % N
        power[b] = re[b] * re[b] + im[b] * im[b] + re[m] * re[m] + im[m] * im[m]
      }
    })
  }
  const level = stems.map(() => new Float32Array(N / 2 + 1))
  const re = new Float32Array(N)
  const im = new Float32Array(N)
  const gain = new Float32Array(N / 2 + 1)
  read(0)
  for (let t = 0; t < frames; t++) {
    if (t + 1 < frames) read(t + 1)
    const now = slots[t % 3]
    const before = slots[(t + 2) % 3]
    const after = slots[(t + 1) % 3]
    for (let s = 0; s < stems.length; s++)
      for (let b = 0; b <= N / 2; b++) level[s][b] = 0.5 * now[s].power[b] + 0.25 * (before[s].power[b] + after[s].power[b])
    const start = (t - 3) * HOP
    which.forEach((s, w) => {
      const gate = gates[s][t]
      if (gate <= 0) return
      for (let b = 0; b <= N / 2; b++) {
        let rest = 0
        for (let o = 0; o < stems.length; o++) if (o !== s) rest += level[o][b]
        // Squared: what clearly belongs here stays as it is, only the clearly quieter is taken away.
        const mine = level[s][b] * level[s][b]
        gain[b] = Math.max(set.floor, mine / (mine + set.others * rest * rest + 1e-20))
      }
      const z = now[s]
      for (let b = 0; b <= N / 2; b++) {
        // Next to each other they move together, so nothing starts to twitter.
        const g = (gate * (gain[Math.max(0, b - 1)] + 2 * gain[b] + gain[Math.min(N / 2, b + 1)])) / 4
        re[b] = z.re[b] * g
        im[b] = z.im[b] * g
        if (b && b < N / 2) {
          re[N - b] = z.re[N - b] * g
          im[N - b] = z.im[N - b] * g
        }
      }
      fftComplex(f, im, re) // swapped: backwards
      const [l, r] = out[w]
      for (let i = Math.max(0, -start); i < N && start + i < length; i++) {
        l[start + i] += (re[i] * f.win[i]) / (1.5 * N)
        r[start + i] += (im[i] * f.win[i]) / (1.5 * N)
      }
    })
    if (t % 200 === 0) onProgress?.(t / frames)
  }
  return out
}

/** For every stem and frame: 1 = it plays, 0 = only leftovers. Fades in just before a sound, and out slowly. */
function gateCurves(stems: Stereo[], frames: number, set: Setting): Float32Array[] {
  const loud = stems.map(([l, r]) => {
    const e = new Float32Array(frames)
    for (let t = 0; t < frames; t++) {
      const from = Math.max(0, (t - 3) * HOP)
      const to = Math.min(l.length, (t - 3) * HOP + N)
      let sum = 0
      for (let i = from; i < to; i++) sum += l[i] * l[i] + r[i] * r[i]
      e[t] = sum / N
    }
    return e
  })
  const ratio = (db: number) => Math.pow(10, db / 10)
  return loud.map((e) => {
    const top = Float32Array.from(e).sort()[Math.floor(frames * 0.95)]
    const g = new Float32Array(frames)
    for (let t = 0; t < frames; t++) {
      let song = 0
      for (const o of loud) song += o[t]
      g[t] = e[t] > top * ratio(set.own) || e[t] > song * ratio(set.song) ? 1 : 0
    }
    const ahead = 6
    const hold = 20
    const open = new Float32Array(frames)
    for (let t = 0; t < frames; t++) if (g[t]) for (let i = Math.max(0, t - ahead); i <= Math.min(frames - 1, t + hold); i++) open[i] = 1
    const up = 1 / 4
    const down = 1 / 16
    for (let t = 1; t < frames; t++) open[t] = Math.min(open[t], open[t - 1] + up)
    for (let t = 1; t < frames; t++) open[t] = Math.max(open[t], open[t - 1] - down)
    return open
  })
}
