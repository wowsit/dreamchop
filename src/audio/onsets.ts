/**
 * Finding where sounds start ("hits") so chops begin right before a note, chord or drum.
 *
 * 1. Spectral flux: split the audio into frequency bands (FFT) and measure how much
 *    *new* energy appears in each band. This catches soft chord changes and new notes,
 *    not only loud drums. A small max-filter over the previous frame ignores vibrato.
 * 2. Pick the strongest peaks, spread out, so the slider gives a predictable count.
 * 3. Refine each hit in the waveform: move back to the quiet point just before the
 *    attack, then onto a zero crossing, so pads start clean without clicks.
 */

const PAD_MAX = 16

// ---------- FFT (radix-2, in place) ----------

export type Fft = { n: number; rev: Uint32Array; cos: Float32Array; sin: Float32Array; win: Float32Array }
const ffts = new Map<number, Fft>()

export function getFft(n: number): Fft {
  let f = ffts.get(n)
  if (f) return f
  const bits = Math.log2(n)
  const rev = new Uint32Array(n)
  for (let i = 0; i < n; i++) {
    let r = 0
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
    rev[i] = r
  }
  const cos = new Float32Array(n / 2)
  const sin = new Float32Array(n / 2)
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / n)
    sin[i] = Math.sin((-2 * Math.PI * i) / n)
  }
  const win = new Float32Array(n)
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)
  f = { n, rev, cos, sin, win }
  ffts.set(n, f)
  return f
}

function fftMag(f: Fft, re: Float32Array, im: Float32Array, out: Float32Array) {
  fftInPlace(f, re, im)
  for (let k = 0; k < out.length; k++) out[k] = Math.log1p(100 * Math.hypot(re[k], im[k]))
}

/** In-place FFT of re (im is cleared first). */
export function fftInPlace(f: Fft, re: Float32Array, im: Float32Array) {
  im.fill(0)
  fftComplex(f, re, im)
}

/** In-place FFT of re + i·im. Backwards (times n): swap re and im. */
export function fftComplex(f: Fft, re: Float32Array, im: Float32Array) {
  const { n, rev, cos, sin } = f
  for (let i = 0; i < n; i++) {
    const j = rev[i]
    if (j > i) {
      const t = re[i]
      re[i] = re[j]
      re[j] = t
      const u = im[i]
      im[i] = im[j]
      im[j] = u
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2
    const step = n / size
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < half; k++) {
        const c = cos[k * step]
        const s = sin[k * step]
        const a = i + k
        const b = a + half
        const tr = re[b] * c - im[b] * s
        const ti = re[b] * s + im[b] * c
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
      }
    }
  }
}

// ---------- analysis ----------

export function mono(buf: AudioBuffer): Float32Array {
  if (buf.numberOfChannels === 1) return buf.getChannelData(0)
  const cached = monoCache.get(buf)
  if (cached) return cached
  const out = new Float32Array(buf.length)
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c)
    for (let i = 0; i < d.length; i++) out[i] += d[i] / buf.numberOfChannels
  }
  monoCache.set(buf, out)
  return out
}
const monoCache = new WeakMap<AudioBuffer, Float32Array>()

type Curve = { flux: Float32Array; hop: number; t0: number; sr: number }

/** Onset strength over [from, to], one value per hop. */
export function onsetCurve(buf: AudioBuffer, from: number, to: number, n = 2048, hop = 512): Curve {
  const sr = buf.sampleRate
  const x = mono(buf)
  const f = getFft(n)
  const bins = Math.min(n / 2, Math.floor((16000 / sr) * n)) // ignore hiss above 16 kHz
  const re = new Float32Array(n)
  const im = new Float32Array(n)
  let prev = new Float32Array(bins)
  let cur = new Float32Array(bins)
  // Frames are centred on their time, so the curve lines up with the audio.
  const first = Math.floor(from * sr) - n / 2
  const frames = Math.max(0, Math.floor(((to - from) * sr) / hop))
  const flux = new Float32Array(frames)
  for (let k = -1; k < frames; k++) {
    const s = first + k * hop
    for (let i = 0; i < n; i++) {
      const j = s + i
      re[i] = j >= 0 && j < x.length ? x[j] * f.win[i] : 0
    }
    fftMag(f, re, im, cur)
    if (k >= 0) {
      let sum = 0
      for (let b = 1; b < bins - 1; b++) {
        const ref = Math.max(prev[b - 1], prev[b], prev[b + 1]) // SuperFlux-style vibrato guard
        const d = cur[b] - ref
        if (d > 0) sum += d
      }
      flux[k] = sum / bins
    }
    const t = prev
    prev = cur
    cur = t
  }
  return { flux, hop, t0: from, sr }
}

export type Peak = { t: number; s: number }

/** Local maxima that stand out from their surroundings. */
export function peaks(c: Curve): Peak[] {
  const { flux, hop, sr, t0 } = c
  const sec = hop / sr
  const wPeak = Math.max(1, Math.round(0.03 / sec))
  const wMean = Math.max(2, Math.round(0.1 / sec))
  let max = 0
  for (const v of flux) max = Math.max(max, v)
  if (max <= 0) return []
  const out: Peak[] = []
  for (let k = 0; k < flux.length; k++) {
    const v = flux[k]
    let isMax = true
    for (let j = Math.max(0, k - wPeak); j <= Math.min(flux.length - 1, k + wPeak); j++) {
      if (flux[j] > v) {
        isMax = false
        break
      }
    }
    if (!isMax) continue
    let mean = 0
    let cnt = 0
    for (let j = Math.max(0, k - wMean); j <= Math.min(flux.length - 1, k + wMean); j++) {
      mean += flux[j]
      cnt++
    }
    const s = (v - mean / cnt) / max
    if (s > 0.04) out.push({ t: t0 + k * sec, s })
  }
  return out
}

/**
 * Move a rough hit time to where the sound really begins: the quietest point
 * in the few milliseconds before the attack, then the nearest zero crossing.
 */
export function refine(buf: AudioBuffer, t: number, back = 0.04, ahead = 0.02): number {
  const x = mono(buf)
  const sr = buf.sampleRate
  const blk = Math.max(1, Math.round(sr / 1000)) // 1 ms
  const a = Math.max(0, Math.floor((t - back) * sr))
  const b = Math.min(x.length, Math.floor((t + ahead) * sr))
  const env: number[] = []
  for (let i = a; i + blk <= b; i += blk) {
    let m = 0
    for (let j = i; j < i + blk; j++) m = Math.max(m, Math.abs(x[j]))
    env.push(m)
  }
  if (env.length < 4) return zeroCross(x, Math.round(t * sr), sr) / sr
  // Steepest rise = the attack.
  let atk = 1
  let best = -Infinity
  for (let i = 1; i < env.length; i++) {
    const r = env[i] - env[i - 1]
    if (r > best) {
      best = r
      atk = i
    }
  }
  // Walk back to the valley before it.
  let v = atk - 1
  while (v > 0 && env[v - 1] <= env[v] * 1.02) v--
  return zeroCross(x, a + v * blk, sr) / sr
}

function zeroCross(x: Float32Array, i: number, sr: number): number {
  const lim = Math.round(sr * 0.003)
  for (let d = 0; d < lim; d++) {
    const j = i - d
    if (j > 0 && j < x.length && (x[j - 1] <= 0) !== (x[j] <= 0)) return j
  }
  return Math.max(0, Math.min(x.length - 1, i))
}

/** How many chops the Fewer…More slider asks for. */
const chopsFor = (amount: number) => Math.round(4 + amount * (PAD_MAX - 4))

/**
 * Cut points inside [from, to]. amount 0 = a few big chops, 1 = up to 16 small ones.
 */
/** The hits of one section don't change while you turn the Chops knob: keep the last few per song. */
const peakMemo = new WeakMap<AudioBuffer, Map<string, Peak[]>>()
function sectionPeaks(buf: AudioBuffer, from: number, to: number): Peak[] {
  let m = peakMemo.get(buf)
  if (!m) peakMemo.set(buf, (m = new Map()))
  const key = `${from}|${to}`
  let p = m.get(key)
  if (!p) {
    p = peaks(onsetCurve(buf, from, to))
    m.set(key, p)
    if (m.size > 8) m.delete(m.keys().next().value as string)
  }
  return p
}

export function detectHits(buf: AudioBuffer, from: number, to: number, amount: number): number[] {
  const want = chopsFor(amount)
  const len = to - from
  const all = sectionPeaks(buf, from, to)
  // Spread them out: shorter chops than this rarely make a playable sound.
  const gap = Math.max(0.1, Math.min(0.25, len / (want * 3)))
  const chosen: Peak[] = []
  for (const p of [...all].sort((a, b) => b.s - a.s)) {
    if (chosen.length >= want) break
    if (chosen.every((c) => Math.abs(c.t - p.t) >= gap)) chosen.push(p)
  }
  const times = chosen
    .map((p) => Math.max(from, refine(buf, p.t)))
    .filter((t) => t < to - 0.12) // a last chop shorter than this is just a blip
    .sort((a, b) => a - b)
  // Chops cover the whole section, so pads 1, 2, 3… play it back in order.
  if (times.length === 0 || times[0] - from > 0.05) {
    times.unshift(from)
    if (times.length > want) times.splice(times.length - 1, 1)
  } else times[0] = from
  return times.filter((t, i) => i === 0 || t - times[i - 1] > 0.05).slice(0, PAD_MAX)
}

/** Snap a hand-placed cut to the nearest real hit, if one is close. */
export function snapCut(buf: AudioBuffer, t: number, before = 0.08, after = 0.08): number {
  const from = Math.max(0, t - before)
  const to = Math.min(buf.duration, t + after)
  const ps = peaks(onsetCurve(buf, from, to, 1024, 256))
  if (!ps.length) return refine(buf, t, 0.01, 0.005)
  const best = ps.reduce((a, b) => (b.s - Math.abs(b.t - t) * 2 > a.s - Math.abs(a.t - t) * 2 ? b : a))
  return refine(buf, best.t)
}

export function equalCuts(from: number, to: number, parts: number): number[] {
  return Array.from({ length: parts }, (_, i) => from + ((to - from) * i) / parts)
}

/**
 * Pick a good section to start with: about 4 bars long, starting on a strong hit,
 * in the part of the song with the most going on (skips quiet intros and fades).
 */
export function suggestZone(buf: AudioBuffer, bpm: number | null): { start: number; end: number } {
  const d = buf.duration
  let len = bpm ? (16 * 60) / bpm : 8
  while (len > 16) len /= 2
  while (len < 5) len *= 2
  if (d <= len + 2) return { start: 0, end: d }

  const c = onsetCurve(buf, 0, d, 1024, 1024)
  const sec = c.hop / c.sr
  const ps = peaks(c)
  if (!ps.length) return { start: 0, end: Math.min(d, len) }

  // Loudness per frame, to avoid windows that dip into silence.
  const x = mono(buf)
  const hopS = c.hop
  const loud = new Float32Array(c.flux.length)
  for (let k = 0; k < loud.length; k++) {
    let m = 0
    for (let j = k * hopS; j < Math.min(x.length, (k + 1) * hopS); j += 4) m += x[j] * x[j]
    loud[k] = 10 * Math.log10(m / (hopS / 4) + 1e-10)
  }
  const sorted = [...loud].sort((a, b) => a - b)
  const typical = sorted[Math.floor(sorted.length * 0.6)]

  let best = { start: 0, score: -Infinity }
  for (const p of ps) {
    if (p.s < 0.15 || p.t + len > d - 0.5) continue
    const inside = ps.filter((q) => q.t >= p.t && q.t < p.t + len)
    let score = 0
    for (const q of inside) score += Math.min(q.s, 0.5)
    const k0 = Math.floor(p.t / sec)
    const k1 = Math.min(loud.length, Math.floor((p.t + len) / sec))
    let quiet = 0
    for (let k = k0; k < k1; k++) if (loud[k] < typical - 15) quiet++
    score -= (quiet / Math.max(1, k1 - k0)) * 10
    score += p.s * 2 // start on a strong hit
    if (score > best.score) best = { start: p.t, score }
  }
  const start = refine(buf, best.start)
  // End right before the hit that starts the next bar, so the section loops in time.
  const near = ps.filter((q) => Math.abs(q.t - (best.start + len)) < 0.2 && q.s > 0.1)
  const next = near.sort((a, b) => Math.abs(a.t - best.start - len) - Math.abs(b.t - best.start - len))[0]
  const end = next ? refine(buf, next.t) : start + len
  return { start, end: Math.min(d, end) }
}

/** Every clear hit in [from, to] (song seconds), each moved to where its sound really begins. */
export function allHits(buf: AudioBuffer, from: number, to: number, min = 0.08): number[] {
  const out: number[] = []
  for (const p of peaks(onsetCurve(buf, from, to, 1024, 256))) {
    if (p.s < min) continue
    const t = refine(buf, p.t)
    if (t > from && t < to && (!out.length || t - out[out.length - 1] > 0.03)) out.push(t)
  }
  return out
}

/** The nearest zero crossing just before t (within 3 ms), so a cut doesn't click. */
export function nearZero(buf: AudioBuffer, t: number): number {
  const sr = buf.sampleRate
  return zeroCross(mono(buf), Math.round(t * sr), sr) / sr
}
