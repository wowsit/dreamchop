import { describe, expect, it } from 'vitest'
import { detectPitch, hzToMidi, tuneOf } from './pitch'
import { seeded } from '../project/piano'

const SR = 44100
function signal(seconds: number, f: (t: number) => number, attack = 0.01, decay = 0): Float32Array {
  const x = new Float32Array(Math.round(seconds * SR))
  for (let i = 0; i < x.length; i++) {
    const t = i / SR
    const env = Math.min(1, t / attack) * Math.exp(-decay * t)
    x[i] = f(t) * env
  }
  return x
}
const sine = (hz: number) => (t: number) => 0.6 * Math.sin(2 * Math.PI * hz * t)
/** A richer tone: harmonics getting quieter, like most real instruments. */
const harmonic = (hz: number) => (t: number) => [1, 0.6, 0.45, 0.3, 0.2, 0.12].reduce((s, a, k) => s + a * 0.3 * Math.sin(2 * Math.PI * hz * (k + 1) * t + k), 0)

describe('pitch detection', () => {
  it('finds the frequency of a sine', () => {
    for (const hz of [55, 110, 220, 440, 880]) expect(detectPitch(signal(1, sine(hz)), SR)! / hz).toBeCloseTo(1, 2)
  })
  it('finds the fundamental of a harmonic tone, not an overtone', () => {
    for (const hz of [98, 146.83, 261.63]) expect(Math.round(hzToMidi(detectPitch(signal(1, harmonic(hz), 0.005, 1.5), SR)!))).toBe(Math.round(hzToMidi(hz)))
  })
  it('finds the fundamental even when the second harmonic is louder', () => {
    const f = (t: number) => 0.25 * Math.sin(2 * Math.PI * 130.81 * t) + 0.5 * Math.sin(2 * Math.PI * 261.63 * t) + 0.2 * Math.sin(2 * Math.PI * 392.44 * t)
    expect(Math.round(hzToMidi(detectPitch(signal(1, f), SR)!))).toBe(48)
  })
  it('gives no answer for noise and silence', () => {
    const rnd = seeded(3)
    expect(detectPitch(signal(1, () => rnd() * 2 - 1), SR)).toBeNull()
    expect(detectPitch(new Float32Array(SR), SR)).toBeNull()
    expect(detectPitch(new Float32Array(100), SR)).toBeNull()
  })
  it('turns a sound into semitones from C4, with the playback rate', () => {
    expect(tuneOf([signal(0.8, sine(220))], SR)).toBe(-3) // A3
    expect(tuneOf([signal(0.8, sine(220)), signal(0.8, sine(220))], SR, 2)).toBe(9) // played twice as fast: A4
    expect(tuneOf([signal(0.8, harmonic(261.63))], SR)).toBe(0)
  })
})
