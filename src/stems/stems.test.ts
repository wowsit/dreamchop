import { describe, expect, it } from 'vitest'
import { cleanStems } from './clean'
import { PIECE, RATE, addSpec, pieceStarts, pieceWeight, toSpec, type Stereo } from './demucs'

const tone = (n: number, hz: number, gain: number): Float32Array => Float32Array.from({ length: n }, (_, i) => gain * Math.sin((2 * Math.PI * hz * i) / RATE))
const rms = (x: Float32Array, from: number, to: number) => Math.sqrt(x.subarray(from, to).reduce((a, v) => a + v * v, 0) / (to - from))
/** How loud one tone is in a sound. */
function toneIn(x: Float32Array, hz: number, from: number, to: number) {
  let c = 0
  let s = 0
  for (let i = from; i < to; i++) {
    c += x[i] * Math.cos((2 * Math.PI * hz * i) / RATE)
    s += x[i] * Math.sin((2 * Math.PI * hz * i) / RATE)
  }
  return (2 * Math.hypot(c, s)) / (to - from)
}

describe('pieces for the model', () => {
  it('cover the whole song, and the last one ends with it', () => {
    for (const n of [1000, PIECE, PIECE + 1, PIECE * 3 + 777]) {
      const starts = pieceStarts(n)
      expect(starts[0]).toBe(0)
      if (n > PIECE) expect(starts.at(-1)).toBe(n - PIECE)
      for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeLessThan(PIECE)
    }
    expect(Math.min(...[0, 100, PIECE - 1].map((i) => pieceWeight()[i]))).toBeGreaterThan(0)
  })

  it('come back the same from a spectrogram', () => {
    const piece: Stereo = [tone(PIECE, 440, 0.5), tone(PIECE, 1234, 0.3)]
    const back: Stereo = [new Float32Array(PIECE), new Float32Array(PIECE)]
    addSpec(toSpec(piece), 0, back)
    for (const c of [0, 1]) {
      let worst = 0
      for (let i = 4096; i < PIECE - 4096; i++) worst = Math.max(worst, Math.abs(back[c][i] - piece[c][i]))
      expect(worst).toBeLessThan(1e-3)
    }
  })
})

describe('cleaning stems', () => {
  const n = RATE * 3
  const make = (): Stereo[] => {
    // A: 440 Hz with a little of B's 3000 Hz in it. B: 3000 Hz, and in its last second only A's leftovers.
    const a = tone(n, 440, 0.3)
    const b = tone(n, 3000, 0.3)
    b.fill(0, RATE * 2)
    const left = tone(n, 3000, 0.006)
    const leftA = tone(n, 440, 0.0004)
    const s1 = a.map((v, i) => v + left[i])
    const s2 = b.map((v, i) => v + leftA[i])
    return [[s1, s1.slice()], [s2, s2.slice()]]
  }

  it('takes leftovers away and keeps the sound itself', () => {
    for (const amount of ['light', 'strong'] as const) {
      const [a, b] = cleanStems(make(), amount)
      expect(toneIn(a[0], 3000, RATE / 2, RATE)).toBeLessThan(0.0015)
      expect(toneIn(a[0], 440, RATE / 2, RATE)).toBeCloseTo(0.3, 2)
      expect(toneIn(b[1], 3000, RATE / 2, RATE)).toBeCloseTo(0.3, 2)
      expect(rms(b[0], RATE * 2.5, n)).toBe(0)
    }
  })

  it('cleans just one, the same way', () => {
    const [only] = cleanStems(make(), 'light', [0])
    expect(only).toEqual(cleanStems(make(), 'light')[0])
  })

  it('leaves a stem alone that has nothing beside it', () => {
    const s: Stereo = [tone(n, 440, 0.3), tone(n, 440, 0.3)]
    const [out] = cleanStems([s], 'strong')
    let worst = 0
    for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(out[0][i] - s[0][i]))
    expect(worst).toBeLessThan(1e-3)
  })
})
