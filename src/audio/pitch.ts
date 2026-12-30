/**
 * The real pitch of a sound: which note it plays. Pure functions on samples (no Web Audio), so they
 * can be tested with made-up signals.
 *
 * Method: YIN (de Cheveigné & Kawahara 2002) on a few frames of the steadiest loud part of the sound
 * (after the attack). The answer is the median of the frames; if the frames disagree, or none of them
 * is clearly periodic (drums, noise), there is no answer (null).
 */

/** Everything at or below this YIN value counts as a clear period. */
const THRESHOLD = 0.15
/** A frame is only trusted if its best dip is at least this clear. */
const TRUST = 0.25

/** One frame: the frequency in Hz and how clear it was (0 = perfect), or null. */
export function yin(x: Float32Array, start: number, size: number, sr: number, minHz = 40, maxHz = 2000): { hz: number; clarity: number } | null {
  const maxTau = Math.min(Math.floor(sr / minHz), Math.floor(size / 2))
  const minTau = Math.max(2, Math.floor(sr / maxHz))
  if (maxTau <= minTau + 2 || start + size + maxTau > x.length) return null
  const d = new Float64Array(maxTau + 1)
  for (let tau = 1; tau <= maxTau; tau++) {
    let s = 0
    for (let i = 0; i < size; i++) {
      const v = x[start + i] - x[start + i + tau]
      s += v * v
    }
    d[tau] = s
  }
  // Cumulative mean normalized difference.
  const c = new Float64Array(maxTau + 1)
  c[0] = 1
  let sum = 0
  for (let tau = 1; tau <= maxTau; tau++) {
    sum += d[tau]
    c[tau] = sum > 0 ? (d[tau] * tau) / sum : 1
  }
  // The first dip under the threshold (this avoids picking an octave too low); else the deepest one.
  let tau = -1
  for (let t = minTau; t < maxTau; t++) {
    if (c[t] < THRESHOLD) {
      while (t + 1 < maxTau && c[t + 1] < c[t]) t++
      tau = t
      break
    }
  }
  if (tau < 0) {
    let best = minTau
    for (let t = minTau; t < maxTau; t++) if (c[t] < c[best]) best = t
    tau = best
  }
  if (c[tau] > TRUST) return null
  // Parabolic interpolation for a fraction of a sample.
  let t = tau
  if (tau > 1 && tau < maxTau) {
    const a = c[tau - 1]
    const b = c[tau]
    const e = c[tau + 1]
    const den = a + e - 2 * b
    if (den > 0) t = tau + (a - e) / (2 * den)
  }
  return { hz: sr / t, clarity: c[tau] }
}

/** The start of the steadiest loud stretch of `len` samples (after the attack), or -1 if it is all quiet. */
export function steadiest(x: Float32Array, sr: number, len: number): number {
  const hop = Math.max(1, Math.floor(sr * 0.01))
  const n = Math.floor(x.length / hop)
  const rms = new Float64Array(n)
  let peak = 0
  for (let k = 0; k < n; k++) {
    let s = 0
    for (let i = k * hop; i < (k + 1) * hop; i++) s += x[i] * x[i]
    rms[k] = Math.sqrt(s / hop)
    if (rms[k] > peak) peak = rms[k]
  }
  if (peak < 1e-4) return -1
  const w = Math.max(1, Math.floor(len / hop))
  // Skip the attack: start looking where the sound first reached its loudest.
  let from = 0
  while (from < n && rms[from] < peak * 0.9) from++
  from = Math.min(from + 2, Math.max(0, n - w))
  let best = -1
  let bestScore = -Infinity
  for (let k = from; k + w <= n; k++) {
    let mean = 0
    for (let j = k; j < k + w; j++) mean += rms[j]
    mean /= w
    if (mean < peak * 0.2) continue
    let v = 0
    for (let j = k; j < k + w; j++) v += (rms[j] - mean) ** 2
    const spread = Math.sqrt(v / w) / mean
    // Loud and steady wins; earlier wins a tie (the sound is usually clearest soon after the attack).
    const score = mean / peak - 2 * spread - (k - from) * 1e-4
    if (score > bestScore) {
      bestScore = score
      best = k
    }
  }
  if (best < 0) best = Math.min(from, Math.max(0, n - w))
  return best * hop
}

/** The fundamental of a sound in Hz, or null when unsure. Looks at about 300 ms of its steadiest part. */
export function detectPitch(x: Float32Array, sr: number): number | null {
  const frame = Math.round(sr * 0.04)
  const maxTau = Math.floor(sr / 40)
  if (x.length < frame + maxTau + 1) return null
  // The frames spread over up to 300 ms (less on short sounds).
  const span = Math.max(0, Math.min(Math.round(sr * 0.3), x.length - frame - maxTau - 1))
  const start = steadiest(x, sr, span + frame + maxTau)
  if (start < 0) return null
  const found: number[] = []
  const frames = 8
  let tried = 0
  for (let f = 0; f < frames; f++) {
    const s = start + Math.floor((span * f) / Math.max(1, frames - 1))
    if (s + frame + maxTau > x.length) break
    tried++
    const r = yin(x, s, frame, sr)
    if (r) found.push(r.hz)
  }
  if (!tried || found.length < Math.max(1, Math.ceil(tried * 0.6))) return null
  found.sort((a, b) => a - b)
  const med = found[Math.floor(found.length / 2)]
  // Most frames must agree within half a semitone.
  const agree = found.filter((hz) => Math.abs(12 * Math.log2(hz / med)) < 0.5).length
  if (agree < Math.ceil(tried * 0.6)) return null
  return med
}

/** MIDI note number (60 = C4) of a frequency, with fractions. */
export const hzToMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440)

/** Average the channels into one. */
export function monoOf(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]
  const out = new Float32Array(channels[0].length)
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i] / channels.length
  return out
}

/**
 * The pad's own note relative to C4, in semitones (e.g. -3 = A3), from its sound played at `rate`
 * (tape-style speed changes raise the pitch). null when unsure.
 */
export function tuneOf(channels: Float32Array[], sr: number, rate = 1): number | null {
  const x = monoOf(channels)
  // A few seconds is plenty; long sounds would only cost time.
  const hz = detectPitch(x.length > sr * 4 ? x.subarray(0, sr * 4) : x, sr)
  if (hz === null) return null
  return Math.round(hzToMidi(hz * rate)) - 60
}
