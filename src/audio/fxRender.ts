import type { FxSlot } from '../project/types'
import { fxTail } from '../project/sound'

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
    const p = f.p
    switch (f.type) {
      case 'saturation': perSample(buf, (x) => sat(x, p.drive), p.mix); break
      case 'distortion': distortion(buf, p.drive, p.style, p.tone, p.mix); break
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
  return buf
}

const chans = (b: AudioBuffer) => [b.getChannelData(0), b.getChannelData(1)]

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
