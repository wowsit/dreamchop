import { Mp3Encoder } from '@breezystack/lamejs'

/** MP3 from raw float samples (one or two channels). Plain function so it also runs in a worker. */
export function mp3FromSamples(left: Float32Array, right: Float32Array | null, sampleRate: number, kbps: number): Uint8Array[] {
  const enc = new Mp3Encoder(right ? 2 : 1, sampleRate, kbps)
  const to16 = (f: Float32Array) => {
    const o = new Int16Array(f.length)
    for (let i = 0; i < f.length; i++) {
      const v = Math.max(-1, Math.min(1, f[i]))
      o[i] = v < 0 ? v * 0x8000 : v * 0x7fff
    }
    return o
  }
  const l = to16(left)
  const r = right ? to16(right) : undefined
  const parts: Uint8Array[] = []
  for (let i = 0; i < l.length; i += 1152) {
    const d = enc.encodeBuffer(l.subarray(i, i + 1152), r?.subarray(i, i + 1152))
    if (d.length) parts.push(d)
  }
  const end = enc.flush()
  if (end.length) parts.push(end)
  return parts
}
