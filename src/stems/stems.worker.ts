import toWav from 'audiobuffer-to-wav'
import type { InferenceSession, Tensor } from 'onnxruntime-web'
import { cleanStems, type Clean } from './clean'
import { PARTS, PIECE, RATE, SPEC_DIMS, WAVE_DIMS, addSpec, pieceStarts, pieceWeight, toSpec, type Part, type Stereo } from './demucs'
import { loadModel } from './model'

/**
 * Splits a song into stems (`song`), or cleans stems there already are (`stems`; with `only`, just
 * that one, and the others help). Everything stays on this device.
 */
export type StemJob = { clean: Clean; gpu: boolean } & ({ song: Stereo } | { stems: Stereo[]; only?: number })
export type StemStep = 'load' | 'split' | 'clean'
export type StemMessage = { step: StemStep; done: number } | { stems: { part?: Part; blob: Blob }[] } | { error: string }

const post = (m: StemMessage) => (self as unknown as Worker).postMessage(m)
const progress = (step: StemStep) => (done: number) => post({ step, done })

self.onmessage = async (e: MessageEvent<StemJob>) => {
  const job = e.data
  try {
    let stems = 'stems' in job ? job.stems : await split(job.song, job.gpu)
    const only = 'stems' in job ? job.only : undefined
    if (job.clean !== 'off') stems = cleanStems(stems, job.clean, only === undefined ? undefined : [only], progress('clean'))
    // Too loud for a file: all of them down together, so they still add up to the song.
    let peak = 1
    for (const s of stems) for (const c of s) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]))
    post({ stems: stems.map((s, i) => ({ part: only === undefined ? PARTS[i] : undefined, blob: wav(s, 1 / peak) })) })
  } catch (err) {
    post({ error: err instanceof Error ? err.message : String(err) })
  }
}

function wav(s: Stereo, gain: number): Blob {
  if (gain !== 1) for (const c of s) for (let i = 0; i < c.length; i++) c[i] *= gain
  const buf = { numberOfChannels: 2, sampleRate: RATE, length: s[0].length, getChannelData: (c: number) => s[c] }
  return new Blob([toWav(buf as unknown as AudioBuffer)], { type: 'audio/wav' })
}

async function open(gpu: boolean): Promise<{ session: InferenceSession; tensor: (data: Float32Array, dims: number[]) => Tensor }> {
  const model = await loadModel(progress('load'))
  const ort = gpu ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm')
  // Both files as they are: more than one core only works with the untouched .mjs. As a blob, because
  // it starts itself again for every core, and some browsers don't load a file from a worker's worker.
  const [wasm, mjs] = await Promise.all(
    gpu
      ? [import('onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'), import('onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url')]
      : [import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url'), import('onnxruntime-web/ort-wasm-simd-threaded.mjs?url')],
  )
  const url = (path: string) => new URL(path, self.location.href).href
  const code = await fetch(url(mjs.default)).then((r) => (r.ok ? r.text() : Promise.reject(new Error("Couldn't load the stem splitter. Check your internet and try again."))))
  ort.env.wasm.wasmPaths = { wasm: url(wasm.default), mjs: URL.createObjectURL(new Blob([code], { type: 'text/javascript' })) }
  // At least 4: private browsers (LibreWolf) always say 2 cores, whatever the computer has.
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(4, Math.min(12, Math.ceil(navigator.hardwareConcurrency / 2))) : 1
  ort.env.logLevel = 'error'
  const session = await ort.InferenceSession.create(model, { executionProviders: [gpu ? 'webgpu' : 'wasm'], graphOptimizationLevel: gpu ? 'basic' : 'all' })
  return { session, tensor: (data, dims) => new ort.Tensor('float32', data, dims) }
}

async function split([l, r]: Stereo, gpu: boolean): Promise<Stereo[]> {
  const { session, tensor } = await open(gpu)
  const length = l.length
  // The model expects a song of normal loudness.
  let mean = 0
  let square = 0
  for (let i = 0; i < length; i++) {
    const m = (l[i] + r[i]) / 2
    mean += m
    square += m * m
  }
  mean /= length
  const loud = Math.sqrt(Math.max(0, square / length - mean * mean)) || 1

  const out = PARTS.map((): Stereo => [new Float32Array(length), new Float32Array(length)])
  const total = new Float32Array(length)
  const weight = pieceWeight()
  const starts = pieceStarts(length)
  progress('split')(0)
  for (const [n, start] of starts.entries()) {
    const wave = new Float32Array(2 * PIECE)
    const piece: Stereo = [wave.subarray(0, PIECE), wave.subarray(PIECE)]
    const long = Math.min(PIECE, length - start)
    for (let i = 0; i < long; i++) {
      piece[0][i] = (l[start + i] - mean) / loud
      piece[1][i] = (r[start + i] - mean) / loud
    }
    const [waveIn, specIn] = [tensor(wave, WAVE_DIMS), tensor(toSpec(piece), SPEC_DIMS)]
    const result = await session.run({ [session.inputNames[0]]: waveIn, [session.inputNames[1]]: specIn })
    const tensors = Object.values(result)
    const waves = tensors.find((t) => t.dims.length === 4)?.data as Float32Array
    const specs = tensors.find((t) => t.dims.length === 5)?.data as Float32Array
    if (!waves || !specs) throw new Error('The stem splitter gave no result.')
    out.forEach((stem, s) => {
      const both: Stereo = [waves.slice(s * 2 * PIECE, (s * 2 + 1) * PIECE), waves.slice((s * 2 + 1) * PIECE, (s * 2 + 2) * PIECE)]
      addSpec(specs, (s * specs.length) / PARTS.length, both)
      for (let c = 0; c < 2; c++) for (let i = 0; i < long; i++) stem[c][start + i] += both[c][i] * weight[i] * loud
    })
    for (let i = 0; i < long; i++) total[start + i] += weight[i]
    for (const t of [waveIn, specIn, ...tensors]) t.dispose()
    progress('split')((n + 1) / starts.length)
  }
  await session.release()
  for (const stem of out) for (const c of stem) for (let i = 0; i < length; i++) c[i] /= total[i]
  return out
}
