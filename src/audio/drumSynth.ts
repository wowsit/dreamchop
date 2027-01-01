/**
 * Drum sounds made from scratch (no samples): kick, 808, snare, clap, hi-hat, tom, rim, perc, crash.
 * Each sound is a few numbers (0…1 knobs, the 808's note in semitones) turned into audio here.
 * The same numbers always give the same sound (the noise is seeded).
 */

import type { DrumKind, DrumVoice } from '../project/types'
export type { DrumKind, DrumVoice }

export type Knob = { k: string; label: string; min?: number; max?: number; step?: number; def: number; tip?: string }
export type KindSpec = { label: string; simple: Knob[]; more: Knob[] }

/** What each kind of drum has to turn. Knobs are 0…1 unless they say otherwise. */
export const DRUM_KINDS: Record<DrumKind, KindSpec> = {
  kick: {
    label: 'Kick',
    simple: [
      { k: 'punch', label: 'Punch', def: 0.6, tip: 'How hard it hits at the start' },
      { k: 'length', label: 'Length', def: 0.35 },
      { k: 'pitch', label: 'Pitch', def: 0.35 },
    ],
    more: [
      { k: 'click', label: 'Click', def: 0.3, tip: 'The short tick at the very start' },
      { k: 'drive', label: 'Drive', def: 0.2, tip: 'Distortion' },
      { k: 'drop', label: 'Pitch drop', def: 0.5, tip: 'How fast the pitch falls' },
      { k: 'sub', label: 'Sub', def: 0, tip: 'A deep layer under the kick that rings longer' },
      { k: 'tone', label: 'Tone', def: 1, tip: 'Dark and boomy … bright (darkens the distortion too)' },
    ],
  },
  '808': {
    label: '808',
    simple: [
      { k: 'length', label: 'Length', def: 0.5 },
      { k: 'note', label: 'Note', min: -12, max: 12, step: 1, def: 0, tip: 'Semitones from C (use "Tune to key" to match a song)' },
      { k: 'slide', label: 'Slide', def: 0.15, tip: 'Starts higher and slides down into the note' },
    ],
    more: [
      { k: 'drive', label: 'Distortion', def: 0.25 },
      { k: 'glide', label: 'Slide time', def: 0.3 },
      { k: 'click', label: 'Click', def: 0.2 },
    ],
  },
  snare: {
    label: 'Snare',
    simple: [
      { k: 'body', label: 'Body', def: 0.5, tip: 'The drum tone' },
      { k: 'snap', label: 'Snap', def: 0.7, tip: 'The rattling noise' },
      { k: 'length', label: 'Length', def: 0.35 },
    ],
    more: [
      { k: 'tone', label: 'Tone', def: 0.4, tip: 'Pitch of the body' },
      { k: 'color', label: 'Noise color', def: 0.5, tip: 'Dark … bright noise' },
      { k: 'clap', label: 'Clap layer', def: 0, tip: 'A clap stacked on the snare, for a bigger, harder crack' },
    ],
  },
  clap: {
    label: 'Clap',
    simple: [
      { k: 'spread', label: 'Spread', def: 0.5, tip: 'How far apart the hands clap' },
      { k: 'length', label: 'Length', def: 0.35 },
    ],
    more: [
      { k: 'tone', label: 'Tone', def: 0.45 },
      { k: 'room', label: 'Room', def: 0.3 },
    ],
  },
  hat: {
    label: 'Hi-hat',
    simple: [
      { k: 'open', label: 'Open', def: 0, tip: 'Closed (short) … open (rings)' },
      { k: 'bright', label: 'Brightness', def: 0.6 },
    ],
    more: [{ k: 'tone', label: 'Metal tone', def: 0.5 }],
  },
  tom: {
    label: 'Tom',
    simple: [
      { k: 'pitch', label: 'Pitch', def: 0.4 },
      { k: 'length', label: 'Length', def: 0.4 },
    ],
    more: [{ k: 'punch', label: 'Punch', def: 0.4 }],
  },
  rim: {
    label: 'Rim',
    simple: [
      { k: 'pitch', label: 'Pitch', def: 0.5 },
      { k: 'length', label: 'Length', def: 0.3 },
    ],
    more: [],
  },
  perc: {
    label: 'Perc',
    simple: [
      { k: 'pitch', label: 'Pitch', def: 0.5 },
      { k: 'length', label: 'Length', def: 0.3 },
    ],
    more: [{ k: 'metal', label: 'Wood … metal', def: 0.3, tip: 'Woody conga … cowbell' }],
  },
  crash: {
    label: 'Crash',
    simple: [
      { k: 'length', label: 'Length', def: 0.5 },
      { k: 'bright', label: 'Brightness', def: 0.6 },
    ],
    more: [],
  },
}

export const DRUM_KIND_LIST = Object.keys(DRUM_KINDS) as DrumKind[]

/** A voice with every knob at its default (plus any given ones). */
export function drumVoice(kind: DrumKind, p: Record<string, number> = {}): DrumVoice {
  const spec = DRUM_KINDS[kind]
  const out: Record<string, number> = {}
  for (const k of [...spec.simple, ...spec.more]) out[k.k] = k.def
  return { kind, p: { ...out, ...p } }
}

export const SR = 44100
/** Longest sound (seconds). */
export const MAX_LEN = 3.2

// ---------- small DSP helpers ----------

function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return ((s >>> 0) / 4294967296) * 2 - 1
  }
}

/** RBJ biquad, in place. */
function biquad(x: Float32Array, type: 'lp' | 'hp' | 'bp', f: number, q = 0.707) {
  const w = (2 * Math.PI * Math.min(f, SR * 0.45)) / SR
  const cs = Math.cos(w)
  const a = Math.sin(w) / (2 * q)
  let b0: number, b1: number, b2: number
  if (type === 'lp') [b0, b1, b2] = [(1 - cs) / 2, 1 - cs, (1 - cs) / 2]
  else if (type === 'hp') [b0, b1, b2] = [(1 + cs) / 2, -(1 + cs), (1 + cs) / 2]
  else [b0, b1, b2] = [a, 0, -a]
  const a0 = 1 + a
  const a1 = -2 * cs
  const a2 = 1 - a
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0
    x2 = x1
    x1 = x[i]
    y2 = y1
    y1 = y
    x[i] = y
  }
  return x
}

const drive = (x: Float32Array, amt: number) => {
  if (amt <= 0.001) return x
  const k = 1 + amt * 8
  const n = Math.tanh(k)
  for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * k) / n
  return x
}

function noise(n: number, seed: number) {
  const r = rng(seed)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) x[i] = r()
  return x
}

/** Sine whose frequency follows f(t); amplitude follows a(t). */
function sweep(n: number, f: (t: number) => number, a: (t: number) => number, out = new Float32Array(n), gain = 1) {
  let ph = 0
  for (let i = 0; i < n; i++) {
    const t = i / SR
    ph += (2 * Math.PI * f(t)) / SR
    out[i] += Math.sin(ph) * a(t) * gain
  }
  return out
}

/** Bank of square waves (the classic metal sound of hats, cowbells, cymbals). */
function metal(n: number, freqs: number[]) {
  const x = new Float32Array(n)
  for (const f of freqs) {
    const per = SR / f
    for (let i = 0; i < n; i++) x[i] += (i % per < per / 2 ? 1 : -1) / freqs.length
  }
  return x
}

const env = (x: Float32Array, a: (t: number) => number) => {
  for (let i = 0; i < x.length; i++) x[i] *= a(i / SR)
  return x
}
const mixInto = (to: Float32Array, from: Float32Array, g: number) => {
  for (let i = 0; i < to.length && i < from.length; i++) to[i] += from[i] * g
  return to
}
/** Seconds of the sound for a 0…1 length knob between lo and hi. */
const span = (v: number, lo: number, hi: number) => lo + (hi - lo) * v * v
/** Kick tone: a low-pass after the distortion (1 = open). */
const kickTone = (x: Float32Array, t: number) => (t >= 0.99 ? x : biquad(biquad(x, 'lp', 150 + t * t * 9000, 0.6), 'lp', 150 + t * t * 9000, 0.6))
/**
 * Lets a sound ring out to silence over its last part (0…1 of its length). Distortion lifts the
 * quiet end of a sound, so without this a long 808 stops dead while it is still loud.
 */
function tail(x: Float32Array, part = 0.25) {
  const n = Math.round(x.length * part)
  for (let i = 0; i < n; i++) x[x.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / n)
  return x
}
function normalize(x: Float32Array, peak = 0.9) {
  let m = 0
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]))
  if (m > 0) for (let i = 0; i < x.length; i++) x[i] *= peak / m
  return x
}

// ---------- the drums ----------

/** The 808's note: C1 plus `note` semitones. */
const noteHz = (note: number) => 32.703 * Math.pow(2, note / 12)

export function renderDrum(v: DrumVoice): Float32Array {
  const p = v.p
  const g = (k: string, d = 0.5) => (p[k] ?? d)
  switch (v.kind) {
    case 'kick': {
      const dur = span(g('length'), 0.12, 1.4)
      const n = Math.round(dur * SR)
      const f0 = 38 + g('pitch') * 45
      const drop = 1 + g('punch') * 5
      const fall = 0.008 + (1 - g('drop')) * 0.05
      const x = sweep(n, (t) => f0 * (1 + (drop - 1) * Math.exp(-t / fall)), (t) => Math.exp((-t * 4.5) / dur) * Math.min(1, t / 0.001))
      const c = biquad(env(noise(n, 11), (t) => Math.exp(-t / 0.004)), 'hp', 2500)
      mixInto(x, c, g('click') * 0.8)
      const sub = g('sub', 0)
      if (sub > 0) {
        const long = Math.min(MAX_LEN, dur * (1 + sub))
        const m = Math.round(long * SR)
        const y = new Float32Array(m)
        y.set(x)
        sweep(m, (t) => f0 * 0.98 * (1 + 0.4 * Math.exp(-t / 0.02)), (t) => Math.exp((-t * 3) / long) * Math.min(1, t / 0.004), y, sub * 0.9)
        return tail(normalize(kickTone(drive(y, g('drive') * 0.8 + g('punch') * 0.15), g('tone', 1))), 0.5)
      }
      return tail(normalize(kickTone(drive(x, g('drive') * 0.8 + g('punch') * 0.15), g('tone', 1))), 0.5)
    }
    case '808': {
      const dur = span(g('length'), 0.35, 3)
      const n = Math.round(dur * SR)
      const f = noteHz(g('note', 0))
      const up = g('slide', 0) * 12
      const gl = 0.02 + g('glide') * 0.25
      const x = sweep(n, (t) => f * Math.pow(2, (up * Math.exp(-t / gl)) / 12), (t) => Math.exp((-t * 3) / dur) * Math.min(1, t / 0.002))
      const c = biquad(env(noise(n, 23), (t) => Math.exp(-t / 0.003)), 'hp', 1800)
      mixInto(x, c, g('click') * 0.5)
      drive(x, g('drive'))
      return tail(normalize(biquad(x, 'lp', 3000 + g('drive') * 6000)), 0.6)
    }
    case 'snare': {
      const dur = span(g('length'), 0.1, 0.7)
      const n = Math.round(dur * SR)
      const f1 = 150 + g('tone') * 160
      const body = new Float32Array(n)
      const bd = (t: number) => Math.exp(-t / (0.04 + g('length') * 0.05))
      sweep(n, (t) => f1 * (1 + 0.5 * Math.exp(-t / 0.01)), bd, body)
      sweep(n, (t) => f1 * 1.62 * (1 + 0.4 * Math.exp(-t / 0.01)), bd, body, 0.5)
      const nz = noise(n, 37)
      biquad(nz, 'hp', 900 + g('color') * 3500)
      biquad(nz, 'lp', 7000 + g('color') * 9000)
      env(nz, (t) => Math.exp((-t * 4) / dur))
      const x = mixInto(mixInto(new Float32Array(n), body, g('body') * 1.2), nz, g('snap') * 1.3)
      const cl = g('clap', 0)
      if (cl > 0) mixInto(x, normalize(renderDrum({ kind: 'clap', p: { spread: 0.35, length: g('length'), tone: 0.5, room: 0.2 } })), cl * 1.1)
      return tail(normalize(drive(x, 0.15)))
    }
    case 'clap': {
      const dur = span(g('length'), 0.15, 0.9)
      const n = Math.round(dur * SR)
      const gap = 0.006 + g('spread') * 0.014
      const nz = noise(n, 41)
      biquad(nz, 'bp', 800 + g('tone') * 1800, 1.1)
      biquad(nz, 'hp', 400)
      const room = g('room')
      env(nz, (t) => {
        let a = 0
        for (let k = 0; k < 3; k++) {
          const d = t - k * gap
          if (d >= 0) a = Math.max(a, Math.exp(-d / 0.005))
        }
        const lt = t - 3 * gap
        return Math.max(a, lt > 0 ? 0.7 * Math.exp((-lt * 4) / dur) * (1 + room) : 0)
      })
      return tail(normalize(nz))
    }
    case 'hat': {
      const open = g('open', 0)
      const tau = 0.018 + open * open * 0.55
      const dur = Math.min(MAX_LEN, 0.05 + tau * 5)
      const n = Math.round(dur * SR)
      const s = 0.7 + g('tone') * 0.8
      const x = metal(n, [205.3, 304.4, 369.6, 522.7, 540, 800].map((f) => f * s * 2))
      mixInto(x, noise(n, 53), 0.25)
      biquad(x, 'bp', 9000 + g('bright') * 3000, 0.8)
      biquad(x, 'hp', 6000 + g('bright') * 2500)
      env(x, (t) => Math.exp(-t / tau) * Math.min(1, t / 0.0005))
      return tail(normalize(x))
    }
    case 'tom': {
      const dur = span(g('length'), 0.15, 1)
      const n = Math.round(dur * SR)
      const f0 = 70 + g('pitch') * 220
      const x = sweep(n, (t) => f0 * (1 + g('punch') * 0.8 * Math.exp(-t / 0.03)), (t) => Math.exp((-t * 4) / dur))
      const nz = biquad(env(noise(n, 61), (t) => Math.exp(-t / 0.02)), 'bp', f0 * 4, 1)
      mixInto(x, nz, 0.25)
      return tail(normalize(x))
    }
    case 'rim': {
      const dur = span(g('length'), 0.03, 0.2)
      const n = Math.round(dur * SR)
      const f = 1200 + g('pitch') * 1200
      const x = new Float32Array(n)
      sweep(n, () => f, (t) => Math.exp(-t / (dur * 0.25)), x)
      sweep(n, () => f * 0.5, (t) => Math.exp(-t / (dur * 0.3)), x, 0.6)
      mixInto(x, biquad(env(noise(n, 71), (t) => Math.exp(-t / 0.002)), 'hp', 3000), 0.8)
      return tail(normalize(biquad(x, 'hp', 400)))
    }
    case 'perc': {
      const dur = span(g('length'), 0.06, 0.8)
      const n = Math.round(dur * SR)
      const m = g('metal')
      const f = 180 + g('pitch') * 500
      const wood = sweep(n, (t) => f * (1 + 0.3 * Math.exp(-t / 0.01)), (t) => Math.exp((-t * 5) / dur))
      const bell = metal(n, [f * 2.9, f * 4.3])
      biquad(bell, 'bp', f * 3.6, 2)
      env(bell, (t) => Math.exp((-t * 5) / dur))
      const x = mixInto(mixInto(new Float32Array(n), wood, 1 - m), bell, m * 2)
      return tail(normalize(x))
    }
    case 'crash': {
      const dur = span(g('length'), 0.8, MAX_LEN)
      const n = Math.round(dur * SR)
      const x = noise(n, 83)
      mixInto(x, metal(n, [340, 525, 760, 1030, 1390, 1810].map((f) => f * 1.7)), 0.6)
      biquad(x, 'hp', 3500)
      biquad(x, 'lp', 8000 + g('bright') * 9000)
      env(x, (t) => Math.exp((-t * 4) / dur) * Math.min(1, t / 0.002))
      return tail(normalize(x))
    }
  }
}
