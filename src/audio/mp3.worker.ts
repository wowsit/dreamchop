import { mp3FromSamples } from './mp3Encode'

/** Encodes MP3 off the main thread, so exporting doesn't freeze the app. */
self.onmessage = (e: MessageEvent<{ left: Float32Array; right: Float32Array | null; sampleRate: number; kbps: number }>) => {
  const { left, right, sampleRate, kbps } = e.data
  try {
    const parts = mp3FromSamples(left, right, sampleRate, kbps)
    ;(self as unknown as Worker).postMessage({ parts }, parts.map((p) => p.buffer as ArrayBuffer))
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ error: String(err) })
  }
}
