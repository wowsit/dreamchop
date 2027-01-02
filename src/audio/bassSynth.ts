import type { Bass, BassNote, BassSound } from '../project/types'
import { touches } from '../project/bassIdeas'

/**
 * Basslines made from scratch: sub, 808, bass guitar and synth bass. One voice plays the whole line,
 * so a note can slide into the next one. The same notes and knobs always give the same sound.
 */

export const BASS_SR = 44100
const TAU = 2 * Math.PI
const hz = (pitch: number) => 440 * Math.pow(2, (pitch - 69) / 12)
/** How long each sound rings at most (seconds), and how fast it speaks. */
const RING: Record<BassSound, number> = { sub: 4, '808': 2.2, guitar: 2.4, synth: 3 }

/** A saw without the harsh fold-over at its jump. */
function saw(ph: number, dt: number) {
  let y = 2 * ph - 1
  if (ph < dt) {
    const x = ph / dt
    y -= x + x - x * x - 1
  } else if (ph > 1 - dt) {
    const x = (ph - 1) / dt
    y -= x * x + x + x + 1
  }
  return y
}

export function renderBass({ notes, length, sound, p }: Pick<Bass, 'notes' | 'length' | 'sound' | 'p'>, bpm: number): Float32Array<ArrayBuffer> {
  const sr = BASS_SR
  const beat = (60 / bpm) * sr
  const n = Math.max(1, Math.round(length * beat))
  const out = new Float32Array(n)
  const tone = Math.max(0, Math.min(1, p.tone))
  const drive = Math.max(0, Math.min(1, p.drive))
  const long = Math.max(0, Math.min(1, p.length))
  const glide = p.glide > 0.005 ? 0.01 + p.glide * 0.13 : 0
  const ring = RING[sound] * (0.06 + 0.94 * long * long)

  // Each note: where it starts and ends, and whether it slides out of the one before.
  const line = notes.map((x: BassNote, i) => {
    const slideIn = glide > 0 && touches(notes[i - 1], x)
    const slideOut = glide > 0 && !!notes[i + 1] && touches(x, notes[i + 1])
    return { from: Math.round(x.beat * beat), to: Math.round((x.beat + x.length * (slideOut ? 1 : 0.3 + 0.7 * long)) * beat), f: hz(x.pitch), v: x.v, slideIn }
  })

  const up = 1 - Math.exp(-1 / (sr * (sound === 'sub' ? 0.004 : 0.0012)))
  const down = 1 - Math.exp(-1 / (sr * 0.012))
  const k = 1 + drive * 9 + (sound === '808' ? 0.6 : 0)
  const driven = Math.tanh(k)
  // Dark to bright: what the sound keeps above its root.
  const cut = sound === 'synth' ? 20000 : (sound === 'sub' ? 160 : 260) * Math.pow(2, tone * 5)
  const lp = 1 - Math.exp((-TAU * Math.min(cut, sr * 0.4)) / sr)
  const hp = Math.exp((-TAU * 22) / sr)

  // The strength of a string's partials.
  const partials = Array.from({ length: 12 }, (_, m) => Math.sin((m + 1) * 0.62) * Math.pow(m + 1, -0.75) * 0.95)

  let at = -1
  let f = 0
  let f0 = 0
  let env = 0
  let ph = 0
  let ph2 = 0
  let l1 = 0
  let l2 = 0
  let s1 = 0
  let s2 = 0
  let hx = 0
  let hy = 0
  let rnd = 22222
  for (let i = 0; i < n; i++) {
    while (at + 1 < line.length && i >= line[at + 1].from) {
      at++
      const x = line[at]
      f0 = x.slideIn ? f : x.f
      if (!x.slideIn && env < 1e-3) ph = ph2 = 0
    }
    if (at < 0) continue
    const x = line[at]
    const t = (i - x.from) / sr
    f = f0 === x.f ? x.f : x.f * Math.pow(f0 / x.f, Math.exp(-t / glide))
    const want = i < x.to ? x.v * Math.exp(-t / ring) : 0
    env += (want - env) * (want > env ? (x.slideIn ? up * 0.1 : up) : down)
    let now = f
    if (sound === '808' && !x.slideIn) now *= 1 + 1.6 * Math.exp(-t / 0.011)
    const dt = now / sr
    ph += dt
    if (ph >= 1) ph -= 1
    let y: number
    if (sound === 'synth') {
      ph2 += dt * 1.004
      if (ph2 >= 1) ph2 -= 1
      const raw = saw(ph, dt) * 0.5 + saw(ph2, dt) * 0.35 + Math.sin(TAU * ph) * 0.45
      // A low-pass that opens on each note and closes again.
      const fc = Math.min(sr * 0.2, now * (1 + tone * 3) + 90 * Math.pow(2, tone * 5) * (0.5 + 1.6 * (x.slideIn ? 0.3 : 1) * Math.exp(-t / 0.14)))
      const g = Math.tan((Math.PI * fc) / sr)
      const q = 0.85
      const v3 = raw - s2
      const a1 = 1 / (1 + g * (g + q))
      const v1 = a1 * s1 + a1 * g * v3
      const v2 = s2 + g * v1
      s1 = 2 * v1 - s1
      s2 = 2 * v2 - s2
      y = v2 * 0.9
    } else {
      const sin = Math.sin(TAU * ph)
      const c2 = 2 * Math.cos(TAU * ph)
      if (sound === 'guitar') {
        // A plucked string: higher partials are softer and die sooner.
        let a = 0
        let b = sin
        y = 0
        const fall = Math.exp(-t * (x.slideIn ? 1.2 : 2.6 - 1.6 * tone))
        let amp = 1
        for (let m = 0; m < 12; m++) {
          y += b * partials[m] * amp
          amp *= fall
          const c = c2 * b - a
          a = b
          b = c
        }
      } else y = sin + sin * c2 * (sound === 'sub' ? 0.05 + tone * 0.25 : 0.06 + tone * 0.12)
      // The tick of the finger or the beater.
      if (!x.slideIn && t < 0.02 && sound !== 'sub') {
        rnd = (rnd * 16807) % 2147483647
        y += (rnd / 1073741823.5 - 1) * Math.exp(-t / (sound === 'guitar' ? 0.004 : 0.002)) * (0.25 + tone * 0.5)
      }
    }
    y = Math.tanh(y * env * k) / driven
    l1 += (y - l1) * lp
    l2 += (l1 - l2) * lp
    const z = l2
    hy = hp * (hy + z - hx)
    hx = z
    out[i] = hy * (0.8 - drive * 0.22)
  }
  // The line repeats: it ends in silence, so its start never clicks.
  const end = Math.min(n, Math.round(sr * 0.006))
  for (let i = 0; i < end; i++) out[n - 1 - i] *= i / end
  return out
}
