import { fftInPlace, getFft, mono } from './onsets'

/**
 * Musical key from a song (e.g. "A minor"), using the Krumhansl-Schmuckler method:
 * add up how loud each of the 12 notes is (chroma), then see which key's typical
 * note profile matches best. No library needed, and no license trouble.
 */
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

export function chroma(buf: AudioBuffer, from = 0, to = buf.duration): Float64Array {
  const x = mono(buf)
  const sr = buf.sampleRate
  const n = 8192
  const f = getFft(n)
  const re = new Float32Array(n)
  const im = new Float32Array(n)
  const out = new Float64Array(12)
  const a = Math.floor(from * sr)
  const b = Math.min(x.length - n, Math.floor(to * sr))
  // Look at up to ~400 frames spread over the song: plenty for a stable answer.
  const step = Math.max(n, Math.floor((b - a) / 400))
  const lo = Math.ceil((55 / sr) * n)
  const hi = Math.floor((2000 / sr) * n)
  for (let s = a; s < b; s += step) {
    for (let i = 0; i < n; i++) re[i] = x[s + i] * f.win[i]
    fftInPlace(f, re, im)
    for (let k = lo; k <= hi; k++) {
      const mag = Math.hypot(re[k], im[k])
      const freq = (k * sr) / n
      const note = Math.round(12 * Math.log2(freq / 440)) + 69 // MIDI number
      out[((note % 12) + 12) % 12] += mag
    }
  }
  return out
}

function corr(a: ArrayLike<number>, b: number[], shift: number) {
  let ma = 0
  let mb = 0
  for (let i = 0; i < 12; i++) {
    ma += a[i]
    mb += b[i]
  }
  ma /= 12
  mb /= 12
  let num = 0
  let da = 0
  let db = 0
  for (let i = 0; i < 12; i++) {
    const x = a[(i + shift) % 12] - ma
    const y = b[i] - mb
    num += x * y
    da += x * x
    db += y * y
  }
  return num / Math.sqrt(da * db || 1)
}

export function detectKey(buf: AudioBuffer): string | null {
  const c = chroma(buf)
  if (c.every((v) => v === 0)) return null
  let best = { score: -Infinity, name: '' }
  for (let root = 0; root < 12; root++) {
    const maj = corr(c, MAJOR, root)
    const min = corr(c, MINOR, root)
    if (maj > best.score) best = { score: maj, name: `${NAMES[root]} major` }
    if (min > best.score) best = { score: min, name: `${NAMES[root]} minor` }
  }
  return best.name
}

/** Semitones to move `from` so it lands in the same key as `to` (closest way, -6..+5). */
export function semitonesBetween(from: string, to: string): number {
  const root = (k: string) => NAMES.indexOf(k.split(' ')[0])
  // Compare relative majors so "A minor" and "C major" count as the same key.
  const rel = (k: string) => (root(k) + (k.endsWith('minor') ? 3 : 0)) % 12
  let d = rel(to) - rel(from)
  if (d > 5) d -= 12
  if (d < -6) d += 12
  return d
}
