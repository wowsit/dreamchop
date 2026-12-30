/**
 * Loudness peaks of a sound, worked out once per audio buffer, so waveforms can be drawn at any
 * zoom without reading millions of samples again.
 */
const BLOCK = 256
const cache = new WeakMap<AudioBuffer, Float32Array>()

export function peaksOf(buf: AudioBuffer): Float32Array {
  let p = cache.get(buf)
  if (p) return p
  const d = buf.getChannelData(0)
  const n = Math.ceil(d.length / BLOCK)
  p = new Float32Array(n)
  for (let b = 0; b < n; b++) {
    let m = 0
    const e = Math.min(d.length, (b + 1) * BLOCK)
    for (let i = b * BLOCK; i < e; i++) {
      const v = d[i]
      if (v > m) m = v
      else if (-v > m) m = -v
    }
    p[b] = m
  }
  cache.set(buf, p)
  return p
}

/** The loudest point between two times (seconds, either order) of the sound. */
export function peakBetween(p: Float32Array, sampleRate: number, t0: number, t1: number): number {
  const a = Math.max(0, Math.floor((Math.min(t0, t1) * sampleRate) / BLOCK))
  const b = Math.min(p.length, Math.max(a + 1, Math.ceil((Math.max(t0, t1) * sampleRate) / BLOCK)))
  let m = 0
  for (let i = a; i < b; i++) if (p[i] > m) m = p[i]
  return m
}
