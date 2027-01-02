import { encodeMp3Async } from '../audio/exportMix'
import { wavBlob } from '../audio/render'
import type { Stored } from './account'

/**
 * Big sounds (stems are WAVs of 40 MB) go to the account as MP3. An MP3 starts a little late, and by
 * how much depends on the browser, which would move every cut. So a click goes in front of the sound:
 * where it turns up after decoding says exactly where the sound starts.
 */
const CLICK = 2400
const START = 9600
const TAIL = 2400
const KBPS = 192

/** Small, or already compressed: stays as it is. */
export const keepAsIs = (bytes: number, seconds: number) => bytes < 1_500_000 || (bytes < 20_000_000 && (bytes * 8) / seconds < 340_000)

export async function pack(blob: Blob, buffer: AudioBuffer): Promise<{ blob: Blob; info: Omit<Stored, 'file'> }> {
  if (keepAsIs(blob.size, buffer.duration)) return { blob, info: { type: blob.type } }
  let src = buffer
  // MP3 only knows a few sample rates.
  if (![44100, 48000].includes(src.sampleRate)) {
    const ctx = new OfflineAudioContext(Math.min(2, src.numberOfChannels), Math.ceil(src.duration * 48000), 48000)
    const node = ctx.createBufferSource()
    node.buffer = src
    node.connect(ctx.destination)
    node.start()
    src = await ctx.startRendering()
  }
  const numberOfChannels = Math.min(2, src.numberOfChannels)
  const out = new AudioBuffer({ length: START + src.length + TAIL, numberOfChannels, sampleRate: src.sampleRate })
  for (let c = 0; c < numberOfChannels; c++) {
    const d = out.getChannelData(c)
    d[CLICK] = 0.9
    d.set(src.getChannelData(c), START)
  }
  return { blob: await encodeMp3Async(out, KBPS), info: { type: 'audio/wav', frames: src.length, rate: src.sampleRate } }
}

export async function unpack(blob: Blob, info: Stored): Promise<Blob> {
  if (!info.frames || !info.rate) return new Blob([blob], { type: info.type })
  const buf = await new OfflineAudioContext(2, 1, info.rate).decodeAudioData(await blob.arrayBuffer())
  const start = findClick(buf.getChannelData(0)) + START - CLICK
  const out = new AudioBuffer({ length: info.frames, numberOfChannels: buf.numberOfChannels, sampleRate: info.rate })
  for (let c = 0; c < buf.numberOfChannels; c++) out.getChannelData(c).set(buf.getChannelData(c).subarray(start, start + info.frames))
  return wavBlob(out)
}

/** The loudest moment before the sound starts. */
function findClick(d: Float32Array): number {
  let at = 0
  for (let i = 1; i < 7200 && i < d.length; i++) if (Math.abs(d[i]) > Math.abs(d[at])) at = i
  return at
}

export async function hash(blob: Blob): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('')
}
