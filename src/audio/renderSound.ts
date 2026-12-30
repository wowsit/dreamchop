import type { Cut, SoundSettings } from '../project/types'
import { lengthFactor } from '../project/sound'
import { sliceBuffer } from './sounds'
import { applyFx } from './fxRender'

export type Rendered = { buffer: AudioBuffer; rate: number; seconds: number }

/**
 * Turn a cut of a song + its combined settings into the buffer that plays.
 * Everything that changes the audio itself happens here (offline): slice, reverse,
 * time-stretch, pitch-shift, formant, filters, fades. Gain and pan are applied live.
 *
 * - repitch (tape style): pitch is the returned `rate` (use it as playbackRate); only the
 *   remaining time factor (stretch x tempo) is done by the stretcher.
 * - otherwise rate = 1 and the stretcher (Signalsmith Stretch, run inside an
 *   OfflineAudioContext as an AudioWorklet) does stretch + pitch + formant.
 * Results are cached (LRU, at most 64 entries and about 160 MB) and concurrent identical requests share one Promise.
 */

const MAX_CACHE = 64
/** One minute of 48 kHz stereo is about 23 MB, so 64 long renders could take far more than needed. */
const MAX_CACHE_BYTES = 160e6
const cache = new Map<string, Promise<Rendered>>()
const cacheBytes = new Map<string, number>()
let totalBytes = 0
function forget(key: string) {
  cache.delete(key)
  totalBytes -= cacheBytes.get(key) ?? 0
  cacheBytes.delete(key)
}
const bufferIds = new WeakMap<AudioBuffer, number>()
let nextBufferId = 1
export const idOf = (b: AudioBuffer) => {
  let id = bufferIds.get(b)
  if (!id) bufferIds.set(b, (id = nextBufferId++))
  return id
}

const EPS = 1e-4

export function renderSound(
  song: AudioBuffer,
  cut: Pick<Cut, 'start' | 'end'>,
  s: SoundSettings,
  songBpm: number | null,
  projectBpm: number,
): Promise<Rendered> {
  const lf = lengthFactor(s, songBpm, projectBpm)
  const rate = s.repitch ? Math.pow(2, s.pitch / 12) : 1
  const factor = s.repitch ? lf * rate : lf // time factor the stretcher must apply
  const semitones = s.repitch ? 0 : s.pitch
  const formant = s.repitch ? 0 : s.formant
  const key = JSON.stringify([
    idOf(song), cut.start, cut.end, s.reverse, s.fadeIn, s.fadeOut, s.lowCut, s.highCut,
    +factor.toFixed(6), semitones, formant, +rate.toFixed(6),
    s.fx.length ? [s.fx, projectBpm] : 0,
  ])
  const cached = cache.get(key)
  if (cached) {
    cache.delete(key) // refresh LRU position
    cache.set(key, cached)
    return cached
  }
  const seconds = (cut.end - cut.start) * lf
  const p = render(song, cut, s, factor, semitones, formant, rate, seconds).then((r) => (s.fx.length ? withFx(r, s, projectBpm) : r))
  cache.set(key, p)
  // Size from the length to come (32-bit float samples), known before the render finishes.
  const bytes = Math.max(0, seconds) * song.sampleRate * song.numberOfChannels * 4
  cacheBytes.set(key, bytes)
  totalBytes += bytes
  p.catch(() => forget(key))
  while (cache.size > 1 && (cache.size > MAX_CACHE || totalBytes > MAX_CACHE_BYTES)) forget(cache.keys().next().value as string)
  return p
}

// Offline stretching is heavy: one at a time.
let queue: Promise<unknown> = Promise.resolve()
const enqueue = <T,>(fn: () => Promise<T>): Promise<T> => {
  const r = queue.then(fn, fn)
  queue = r.catch(() => {})
  return r
}

async function render(
  song: AudioBuffer,
  cut: Pick<Cut, 'start' | 'end'>,
  s: SoundSettings,
  factor: number,
  semitones: number,
  formant: number,
  rate: number,
  seconds: number,
): Promise<Rendered> {
  const src = sliceBuffer(song, cut.start, cut.end, s.reverse)
  const needStretch = Math.abs(factor - 1) > EPS || semitones !== 0 || formant !== 0
  const needFilter = s.lowCut > 0 || s.highCut > 0
  let buffer = src
  if (needStretch || needFilter) {
    buffer = await enqueue(() => processOffline(src, needStretch ? factor : 1, semitones, formant, needStretch, s.lowCut, s.highCut))
  }
  fade(buffer, s.fadeIn * rate, s.fadeOut * rate)
  return { buffer, rate, seconds }
}

/** Effects work on what you hear, so the playback speed is baked in first. */
async function withFx(r: Rendered, s: SoundSettings, bpm: number): Promise<Rendered> {
  const baked = Math.abs(r.rate - 1) < EPS ? r.buffer : await enqueue(() => bakeRate(r.buffer, r.rate))
  const buffer = await enqueue(() => applyFx(baked, s.fx, bpm))
  return { buffer, rate: 1, seconds: buffer.duration }
}

function bakeRate(buffer: AudioBuffer, rate: number) {
  const ctx = new OfflineAudioContext(buffer.numberOfChannels, Math.max(1, Math.ceil(buffer.length / rate)), buffer.sampleRate)
  const bs = ctx.createBufferSource()
  bs.buffer = buffer
  bs.playbackRate.value = rate
  bs.connect(ctx.destination)
  bs.start()
  return ctx.startRendering()
}

/** Fades in/out (in buffer seconds), applied to the final result. */
function fade(buf: AudioBuffer, inSec: number, outSec: number) {
  const sr = buf.sampleRate
  const fi = Math.min(buf.length, Math.floor(inSec * sr))
  const fo = Math.min(buf.length, Math.floor(outSec * sr))
  if (!fi && !fo) return
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c)
    for (let i = 0; i < fi; i++) d[i] *= i / fi
    for (let i = 0; i < fo; i++) d[d.length - 1 - i] *= i / fo
  }
}

/** Stretch / pitch / formant (Signalsmith worklet) + filters, all in one OfflineAudioContext. */
async function processOffline(
  src: AudioBuffer,
  factor: number,
  semitones: number,
  formant: number,
  stretch: boolean,
  lowCut: number,
  highCut: number,
): Promise<AudioBuffer> {
  const sr = src.sampleRate
  const ch = src.numberOfChannels
  const outLen = Math.max(1, Math.round(src.length * factor))
  // The stretcher delays its output a little; render extra and drop the start.
  const pad = stretch ? Math.ceil(sr * 0.5) : 0
  const ctx = new OfflineAudioContext(ch, outLen + pad, sr)

  let head: AudioNode
  let delay = 0
  if (stretch) {
    // Loaded on first use, so it isn't part of the first download.
    const { default: SignalsmithStretch } = await import('signalsmith-stretch')
    const node = await SignalsmithStretch(ctx, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [ch] })
    const chans: Float32Array[] = []
    for (let c = 0; c < ch; c++) chans.push(src.getChannelData(c).slice())
    await node.addBuffers(chans)
    delay = await node.latency()
    await node.schedule({
      active: true,
      input: 0,
      output: delay,
      rate: 1 / factor,
      semitones,
      formantSemitones: formant,
      formantCompensation: false,
    })
    head = node
  } else {
    const bs = ctx.createBufferSource()
    bs.buffer = src
    bs.start()
    head = bs
  }
  if (lowCut > 0) {
    const f = ctx.createBiquadFilter()
    f.type = 'highpass'
    f.frequency.value = Math.min(lowCut, sr / 2 - 1)
    head.connect(f)
    head = f
  }
  if (highCut > 0) {
    const f = ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = Math.min(highCut, sr / 2 - 1)
    head.connect(f)
    head = f
  }
  head.connect(ctx.destination)
  const rendered = await ctx.startRendering()

  const skip = Math.round(delay * sr)
  const out = new AudioBuffer({ length: outLen, numberOfChannels: ch, sampleRate: sr })
  for (let c = 0; c < ch; c++) {
    out.copyToChannel(rendered.getChannelData(c).subarray(skip, skip + outLen), c)
  }
  return out
}

/** Render and bake the playback rate in (for saving WAV files). */
export async function renderForExport(
  song: AudioBuffer,
  cut: Pick<Cut, 'start' | 'end'>,
  s: SoundSettings,
  songBpm: number | null,
  projectBpm: number,
): Promise<AudioBuffer> {
  const { buffer, rate } = await renderSound(song, cut, s, songBpm, projectBpm)
  if (Math.abs(rate - 1) < EPS) return buffer
  const ctx = new OfflineAudioContext(buffer.numberOfChannels, Math.max(1, Math.ceil(buffer.length / rate)), buffer.sampleRate)
  const bs = ctx.createBufferSource()
  bs.buffer = buffer
  bs.playbackRate.value = rate
  bs.connect(ctx.destination)
  bs.start()
  return ctx.startRendering()
}
