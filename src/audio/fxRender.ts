import type { FxSlot } from '../project/types'
import { fxTail } from '../project/sound'
import { eqHz } from '../project/fxList'

/**
 * Effects on a sound, rendered offline into its buffer: the same result live, in the
 * playlist and in the export. Time effects (reverb, echo) get room for their tail.
 */
export async function applyFx(input: AudioBuffer, fx: FxSlot[], bpm: number): Promise<AudioBuffer> {
  const list = fx.filter((f) => f.on)
  if (!list.length) return input
  const sr = input.sampleRate
  const tail = Math.ceil(fxTail(list, bpm) * sr)
  // Always stereo (width, chorus etc. need two sides), with silence after for tails.
  let buf = new AudioBuffer({ length: input.length + tail, numberOfChannels: 2, sampleRate: sr })
  for (let c = 0; c < 2; c++) buf.getChannelData(c).set(input.getChannelData(Math.min(c, input.numberOfChannels - 1)))
  const beat = 60 / bpm
  for (const f of list) {
    const p = safe(f)
    switch (f.type) {
      case 'saturation': perSample(buf, (x) => sat(x, p.drive), p.mix); break
      case 'distortion': distortion(buf, p.drive, p.style, p.tone, p.mix); break
      case 'eq': eq(buf, p.low, p.mid, p.freq, p.high); break
      case 'vintage': vintage(buf, p.age, p.filter, p.mix); break
      case 'punch': punch(buf, p.attack, p.sustain, p.mix); break
      case 'room': room(buf, p.size, p.air, p.mix); break
      case 'bitcrush': bitcrush(buf, p.bits, p.down, p.mix); break
      case 'tape': tape(buf, p.wobble, p.warmth); break
      case 'lofi': buf = await lofi(buf, p.amount); break
      case 'vinyl': vinyl(buf, p.amount, p.crackle, input.length); break
      case 'compress': buf = await compress(buf, p.amount); break
      case 'pump': pump(buf, p.depth, p.rate * beat); break
      case 'stutter': stutter(buf, p.rate * beat, p.gap); break
      case 'tapestop': tapeStop(buf, p.beats * beat, input.length); break
      case 'reverb': buf = await reverb(buf, p.size, p.mix); break
      case 'delay': buf = await echo(buf, p.time * beat, p.feedback, p.mix); break
      case 'width': width(buf, p.width); break
      case 'chorus': modDelay(buf, 0.015, 0.006 * p.depth, 0.15 + p.rate * 2, 0, p.mix); break
      case 'flanger': modDelay(buf, 0.002, 0.0025 * p.depth, 0.05 + p.rate * 0.6, 0.65, p.mix); break
      case 'phaser': phaser(buf, p.rate, p.depth, p.mix); break
    }
  }
  // Extreme (overdrive) settings can pile up huge levels: above +6 dB, squash softly to +6 dB.
  for (const d of chans(buf)) {
    let pk = 0
    for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]))
    if (pk > 2) for (let i = 0; i < d.length; i++) d[i] = 2 * Math.tanh(d[i] / 2)
  }
  return buf
}

const chans = (b: AudioBuffer) => [b.getChannelData(0), b.getChannelData(1)]

/**
 * Knobs can go far past their normal range (overdrive mode). Most effects just get extreme;
 * these few would break (runaway echoes, silence, huge files), so they stop at a safe edge.
 */
function safe(f: FxSlot): Record<string, number> {
  const p = { ...f.p }
  const cap = (k: string, lo: number, hi: number) => {
    if (p[k] !== undefined) p[k] = Math.max(lo, Math.min(hi, p[k]))
  }
  cap('feedback', 0, 0.95)
  cap('gap', 0, 0.95)
  cap('size', 0, 2)
  if (f.type === 'pump') cap('depth', 0, 1)
  cap('mix', 0, 3)
  return p
}

function perSample(b: AudioBuffer, f: (x: number) => number, mix = 1) {
  for (const d of chans(b)) for (let i = 0; i < d.length; i++) d[i] = d[i] * (1 - mix) + f(d[i]) * mix
}

/** Soft clipping: quiet parts stay the same level, loud parts get rounded off (a little louder overall). */
function sat(x: number, drive: number) {
  const k = 1 + drive * 7
  return (Math.tanh(x * k) / k) * (1 + drive * 1.2)
}

/**
 * Distortion: pushes the sound hard into a clipping curve, then smooths the harsh top
 * (tone) and brings it back to about the level it came in at, so it gets dirtier, not just louder.
 */
function distortion(b: AudioBuffer, drive: number, style: number, tone: number, mix: number) {
  const k = 1 + drive * drive * 60
  const s = Math.round(style)
  const shape = (x: number) => {
    const y = x * k
    if (s === 1) return Math.max(-1, Math.min(1, y)) // hard clip
    if (s === 2) return Math.sign(y) * (1 - Math.exp(-Math.abs(y) * 1.5)) * (y > 0 ? 1 : 0.85) // fuzz
    if (s === 3) return Math.tanh(y + 0.25) - Math.tanh(0.25) // tube (uneven: warmer)
    return y > 0 ? Math.tanh(y) : Math.tanh(y * 0.6) * 0.95 // crunch (uneven, like an amp)
  }
  const cut = 1200 + tone * tone * 14000
  const a = Math.exp((-2 * Math.PI * cut) / b.sampleRate)
  for (const d of chans(b)) {
    let inE = 0
    for (let i = 0; i < d.length; i++) inE += d[i] * d[i]
    const wet = new Float32Array(d.length)
    let lp = 0
    let outE = 0
    for (let i = 0; i < d.length; i++) {
      lp = (1 - a) * shape(d[i]) + a * lp
      wet[i] = lp
      outE += lp * lp
    }
    // Same loudness as before (a touch more, it should feel stronger).
    const g = outE > 0 ? Math.sqrt(inE / outE) * 1.12 : 0
    for (let i = 0; i < d.length; i++) {
      const v = d[i] * (1 - mix) + Math.max(-1, Math.min(1, wet[i] * g)) * mix
      d[i] = v
    }
  }
}

/** RBJ biquad, in place: low shelf, peak or high shelf with a gain in dB. */
function shelf(d: Float32Array, kind: 'low' | 'peak' | 'high', f: number, gainDb: number, sr: number, q = 0.9) {
  if (Math.abs(gainDb) < 0.05) return
  const A = Math.pow(10, gainDb / 40)
  const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr
  const cs = Math.cos(w), sn = Math.sin(w)
  let b0, b1, b2, a0, a1, a2
  if (kind === 'peak') {
    const al = sn / (2 * q)
    b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A
  } else {
    const al = (sn / 2) * Math.SQRT2
    const sA = 2 * Math.sqrt(A) * al
    if (kind === 'low') {
      b0 = A * (A + 1 - (A - 1) * cs + sA); b1 = 2 * A * (A - 1 - (A + 1) * cs); b2 = A * (A + 1 - (A - 1) * cs - sA)
      a0 = A + 1 + (A - 1) * cs + sA; a1 = -2 * (A - 1 + (A + 1) * cs); a2 = A + 1 + (A - 1) * cs - sA
    } else {
      b0 = A * (A + 1 + (A - 1) * cs + sA); b1 = -2 * A * (A - 1 + (A + 1) * cs); b2 = A * (A + 1 + (A - 1) * cs - sA)
      a0 = A + 1 - (A - 1) * cs + sA; a1 = 2 * (A - 1 - (A + 1) * cs); a2 = A + 1 - (A - 1) * cs - sA
    }
  }
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < d.length; i++) {
    const y = (b0 * d[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0
    x2 = x1; x1 = d[i]; y2 = y1; y1 = y
    d[i] = y
  }
}

function eq(b: AudioBuffer, low: number, mid: number, freq: number, high: number) {
  for (const d of chans(b)) {
    shelf(d, 'low', 120, low, b.sampleRate)
    shelf(d, 'peak', eqHz(freq), mid, b.sampleRate, 1.1)
    shelf(d, 'high', 6000, high, b.sampleRate)
  }
}

const lp1 = (d: Float32Array, cut: number, sr: number) => {
  const a = Math.exp((-2 * Math.PI * Math.min(cut, sr * 0.45)) / sr)
  let y = 0
  for (let i = 0; i < d.length; i++) d[i] = y = (1 - a) * d[i] + a * y
  return d
}
const rmsOf = (d: Float32Array) => {
  let s = 0
  for (let i = 0; i < d.length; i++) s += d[i] * d[i]
  return Math.sqrt(s / Math.max(1, d.length))
}

/**
 * Old 12-bit sampler (SP-1200 style): low sample rate (26 kHz, lower with more grit, like
 * sampling a record sped up and playing it back slow), 12 bits or fewer, a dark output filter
 * and a bit of warmth from the old circuits.
 */
function vintage(b: AudioBuffer, age: number, filter: number, mix: number) {
  const sr = b.sampleRate
  const rate = Math.max(2000, 26040 * (1 - Math.min(0.9, age) * 0.55))
  const hold = sr / rate
  const steps = Math.pow(2, Math.max(3, 12 - age * 4) - 1)
  const cut = 2500 + filter * filter * 15000
  for (const d of chans(b)) {
    const wet = new Float32Array(d.length)
    let held = 0
    let acc = hold
    for (let i = 0; i < d.length; i++) {
      if (acc >= hold) {
        acc -= hold
        held = Math.round(d[i] * steps) / steps
      }
      acc += 1
      wet[i] = held
    }
    lp1(lp1(wet, cut, sr), cut * 1.3, sr)
    const k = 1 + age * 1.5
    for (let i = 0; i < d.length; i++) d[i] = d[i] * (1 - mix) + (Math.tanh(wet[i] * k) / Math.tanh(k)) * mix
  }
}

/**
 * Transient shaper: a fast and a slow loudness follower. Where the fast one jumps above the
 * slow one, a hit starts: that part is made louder (Hit). The rest (Body) is made shorter or longer.
 * The level is brought back to where it was, so it hits harder rather than just louder.
 */
function punch(b: AudioBuffer, attack: number, sustain: number, mix: number) {
  const sr = b.sampleRate
  const fa = Math.exp(-1 / (0.0005 * sr)), fr = Math.exp(-1 / (0.02 * sr))
  const sa = Math.exp(-1 / (0.015 * sr)), sr2 = Math.exp(-1 / (0.15 * sr))
  const body = Math.pow(2, (sustain - 0.5) * 4)
  const ds = chans(b)
  // One shared gain for both sides, from their sum.
  const n = ds[0].length
  const gain = new Float32Array(n)
  let fast = 0, slow = 0
  for (let i = 0; i < n; i++) {
    let x = 0
    for (const d of ds) x = Math.max(x, Math.abs(d[i]))
    fast = x > fast ? fa * fast + (1 - fa) * x : fr * fast + (1 - fr) * x
    slow = x > slow ? sa * slow + (1 - sa) * x : sr2 * slow + (1 - sr2) * x
    const trans = Math.max(0, Math.min(4, fast / (slow + 1e-5) - 1))
    gain[i] = (1 + attack * 2.5 * trans) * Math.pow(body, 1 / (1 + trans * 3))
  }
  for (const d of ds) {
    const before = rmsOf(d)
    const wet = new Float32Array(n)
    for (let i = 0; i < n; i++) wet[i] = d[i] * gain[i]
    const g = before > 0 ? before / (rmsOf(wet) || 1) : 1
    for (let i = 0; i < n; i++) d[i] = d[i] * (1 - mix) + Math.tanh(wet[i] * g * 1.05) * mix
  }
}

/**
 * Room & air: early reflections of a small-to-big room (spread left and right, a bit darker each
 * time) and "air": the very top of the sound, gently driven and added back for shine.
 */
function room(b: AudioBuffer, size: number, air: number, mix: number) {
  const sr = b.sampleRate
  const ds = chans(b)
  const n = ds[0].length
  const scale = 0.5 + Math.min(2, size) * 1.2
  const taps = [7, 11, 17, 23, 31, 41, 53, 67, 83, 101].map((ms, k) => ({ at: Math.round(((ms * scale) / 1000) * sr), g: Math.pow(0.72, k) * 0.55, side: k % 2 }))
  const dry = ds.map((d) => Float32Array.from(d))
  ds.forEach((d, c) => {
    const wet = new Float32Array(n)
    for (const t of taps) {
      const g = t.side === c ? t.g : t.g * 0.55
      for (let i = t.at; i < n; i++) wet[i] += dry[c][i - t.at] * g
    }
    lp1(wet, 7000 - Math.min(1, size) * 3000, sr)
    // Air: only the highs, softly driven, added back.
    const hi = Float32Array.from(dry[c])
    const low = lp1(Float32Array.from(dry[c]), 6000, sr)
    for (let i = 0; i < n; i++) hi[i] = Math.tanh((hi[i] - low[i]) * 3) / 3
    for (let i = 0; i < n; i++) d[i] = dry[c][i] + wet[i] * mix + hi[i] * air * 1.4
  })
}

function bitcrush(b: AudioBuffer, bits: number, down: number, mix: number) {
  const steps = Math.pow(2, Math.round(bits) - 1)
  const n = Math.max(1, Math.round(down))
  for (const d of chans(b)) {
    let hold = 0
    for (let i = 0; i < d.length; i++) {
      if (i % n === 0) hold = Math.round(d[i] * steps) / steps
      d[i] = d[i] * (1 - mix) + hold * mix
    }
  }
}

/** A delay line read with linear interpolation. */
function readAt(d: Float32Array, pos: number) {
  const i = Math.floor(pos)
  if (i < 0 || i + 1 >= d.length) return 0
  const t = pos - i
  return d[i] * (1 - t) + d[i + 1] * t
}

function tape(b: AudioBuffer, wobble: number, warmth: number) {
  const sr = b.sampleRate
  const cut = 16000 - warmth * 9500
  const a = Math.exp((-2 * Math.PI * cut) / sr)
  chans(b).forEach((d) => {
    const src = d.slice()
    let lp = 0
    for (let i = 0; i < d.length; i++) {
      const t = i / sr
      // Slow wow plus a little flutter, in seconds of delay.
      const mod = wobble * (0.0028 * Math.sin(2 * Math.PI * 0.55 * t) + 0.0004 * Math.sin(2 * Math.PI * 6.3 * t))
      let x = wobble > 0 ? readAt(src, i - (0.004 + mod) * sr) : src[i]
      x = sat(x, warmth * 0.25)
      lp = (1 - a) * x + a * lp
      d[i] = lp
    }
  })
}

function vinyl(b: AudioBuffer, amount: number, crackle: number, soundLen: number) {
  const sr = b.sampleRate
  let seed = 12345
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const hiss = 0.02 * amount
  const pops: { at: number; amp: number }[] = []
  const rate = crackle * 6 // pops per second
  for (let t = 0; t < soundLen / sr; t += -Math.log(1 - rnd()) / Math.max(0.01, rate)) pops.push({ at: Math.floor(t * sr), amp: (0.04 + rnd() * 0.16) * amount })
  chans(b).forEach((d, c) => {
    let lp = 0
    for (let i = 0; i < soundLen && i < d.length; i++) {
      lp = 0.75 * lp + 0.25 * (rnd() * 2 - 1)
      d[i] += lp * hiss
    }
    for (const p of pops) for (let k = 0; k < 40 && p.at + k < d.length; k++) d[p.at + k] += p.amp * Math.exp(-k / 6) * (k % 2 ? -1 : 1) * (c ? 0.8 : 1)
  })
}

function pump(b: AudioBuffer, depth: number, period: number) {
  const sr = b.sampleRate
  const n = Math.max(1, Math.round(period * sr))
  const atk = Math.round(0.004 * sr)
  for (const d of chans(b)) {
    for (let i = 0; i < d.length; i++) {
      const k = i % n
      const ph = k / n
      // Down fast on the beat, back up over about half the gap.
      const up = Math.min(1, ph / 0.55)
      let g = 1 - depth * (1 - up * up * (3 - 2 * up))
      if (k < atk) g = 1 - (1 - g) * (k / atk)
      d[i] *= g
    }
  }
}

function stutter(b: AudioBuffer, period: number, gap: number) {
  const sr = b.sampleRate
  const n = Math.max(2, Math.round(period * sr))
  const onLen = Math.max(1, Math.round(n * (1 - gap)))
  const f = Math.min(Math.round(0.003 * sr), Math.floor(onLen / 3))
  for (const d of chans(b)) {
    for (let i = 0; i < d.length; i++) {
      const k = i % n
      let g = k < onLen ? 1 : 0
      if (k < f) g = k / f
      else if (k < onLen && k > onLen - f) g = (onLen - k) / f
      d[i] *= g
    }
  }
}

function tapeStop(b: AudioBuffer, seconds: number, soundLen: number) {
  const sr = b.sampleRate
  const L = Math.min(soundLen, Math.round(seconds * sr))
  const start = soundLen - L
  for (const d of chans(b)) {
    const src = d.slice()
    let pos = start
    for (let k = 0; k < L; k++) {
      const speed = 1 - k / L
      d[start + k] = readAt(src, pos) * Math.min(1, speed * 4)
      pos += speed
    }
  }
}

function width(b: AudioBuffer, w: number) {
  const [l, r] = chans(b)
  for (let i = 0; i < l.length; i++) {
    const m = (l[i] + r[i]) / 2
    const s = ((l[i] - r[i]) / 2) * w
    l[i] = m + s
    r[i] = m - s
  }
}

/** Chorus / flanger: a delay that slowly moves, opposite on the two sides. */
function modDelay(b: AudioBuffer, base: number, depth: number, rate: number, feedback: number, mix: number) {
  const sr = b.sampleRate
  chans(b).forEach((d, c) => {
    const src = d.slice()
    const wet = new Float32Array(d.length)
    for (let i = 0; i < d.length; i++) {
      const lfo = Math.sin(2 * Math.PI * rate * (i / sr) + (c ? Math.PI / 2 : 0))
      const pos = i - (base + depth * (0.5 + 0.5 * lfo)) * sr
      const dl = Math.floor(pos)
      const fb = feedback && dl >= 0 ? wet[dl] * feedback : 0
      wet[i] = readAt(src, pos) + fb
      d[i] = src[i] * (1 - mix * 0.5) + wet[i] * mix * (feedback ? 0.6 : 0.8)
    }
  })
}

/** Four all-pass stages swept by a slow wave. */
function phaser(b: AudioBuffer, rate: number, depth: number, mix: number) {
  const sr = b.sampleRate
  const hz = 0.08 + rate * 1.5
  chans(b).forEach((d, c) => {
    const z = [0, 0, 0, 0]
    let fb = 0
    for (let i = 0; i < d.length; i++) {
      const lfo = 0.5 + 0.5 * Math.sin(2 * Math.PI * hz * (i / sr) + (c ? 0.6 : 0))
      const f = 300 * Math.pow(2, lfo * (1 + depth * 4))
      const t = Math.tan((Math.PI * f) / sr)
      const a = (t - 1) / (t + 1)
      let x = d[i] + fb * 0.5
      for (let s = 0; s < 4; s++) {
        const y = a * x + z[s]
        z[s] = x - a * y
        x = y
      }
      fb = x
      d[i] = d[i] * (1 - mix * 0.5) + x * mix * 0.5
    }
  })
}

/** Run a native audio graph over the buffer. */
async function graph(b: AudioBuffer, build: (ctx: OfflineAudioContext, src: AudioNode) => AudioNode) {
  const ctx = new OfflineAudioContext(2, b.length, b.sampleRate)
  const src = ctx.createBufferSource()
  src.buffer = b
  build(ctx, src).connect(ctx.destination)
  src.start()
  return ctx.startRendering()
}

function lofi(b: AudioBuffer, amount: number) {
  return graph(b, (ctx, src) => {
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 180 + amount * 650
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 7000 - amount * 4200
    lp.Q.value = 1.4
    const peak = ctx.createBiquadFilter()
    peak.type = 'peaking'
    peak.frequency.value = 1500
    peak.gain.value = amount * 5
    // Thin sound loses its bass: a little make-up so it stays about as loud.
    const makeup = ctx.createGain()
    makeup.gain.value = 1 + amount * 0.7
    src.connect(hp).connect(peak).connect(lp).connect(makeup)
    return makeup
  })
}

function compress(b: AudioBuffer, amount: number) {
  return graph(b, (ctx, src) => {
    const c = ctx.createDynamicsCompressor()
    c.threshold.value = -amount * 30
    c.ratio.value = 1 + amount * 7
    c.knee.value = 6
    c.attack.value = 0.006
    c.release.value = 0.15
    src.connect(c)
    return c
  })
}

function reverb(b: AudioBuffer, size: number, mix: number) {
  const sr = b.sampleRate
  const decay = 0.6 + size * 6
  const len = Math.floor(sr * decay)
  const ir = new AudioBuffer({ length: len, numberOfChannels: 2, sampleRate: sr })
  let seed = 777
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  const pre = Math.floor(0.012 * sr)
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c)
    for (let i = pre; i < len; i++) d[i] = rnd() * Math.exp((-6.9 * (i - pre)) / len)
  }
  return graph(b, (ctx, src) => {
    const out = ctx.createGain()
    const dry = ctx.createGain()
    dry.gain.value = 1 - mix * 0.5
    const conv = ctx.createConvolver()
    conv.buffer = ir
    const wet = ctx.createGain()
    wet.gain.value = mix * 0.9
    // Darker tail, like a real room.
    const tone = ctx.createBiquadFilter()
    tone.type = 'lowpass'
    tone.frequency.value = 9000 - size * 4000
    src.connect(dry).connect(out)
    src.connect(conv).connect(tone).connect(wet).connect(out)
    return out
  })
}

function echo(b: AudioBuffer, time: number, feedback: number, mix: number) {
  return graph(b, (ctx, src) => {
    const out = ctx.createGain()
    const dl = ctx.createDelay(4)
    dl.delayTime.value = Math.min(3.9, time)
    const fb = ctx.createGain()
    fb.gain.value = Math.min(0.92, feedback)
    const tone = ctx.createBiquadFilter()
    tone.type = 'lowpass'
    tone.frequency.value = 6500
    const wet = ctx.createGain()
    wet.gain.value = mix
    src.connect(out)
    src.connect(dl)
    dl.connect(tone).connect(fb).connect(dl)
    tone.connect(wet).connect(out)
    return out
  })
}
