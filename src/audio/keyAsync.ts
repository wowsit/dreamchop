import { detectKey } from './key'

/** Same as detectKey, in a worker so the app keeps running; falls back to the main thread if workers fail. */
export function detectKeyAsync(buf: AudioBuffer): Promise<string | null> {
  return new Promise((resolve) => {
    const fallback = () => {
      try {
        resolve(detectKey(buf))
      } catch {
        resolve(null)
      }
    }
    let w: Worker
    try {
      w = new Worker(new URL('./key.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      return fallback()
    }
    let settled = false
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      w.terminate()
      fn()
    }
    w.onmessage = (e: MessageEvent<{ key?: string | null; error?: string }>) =>
      done(() => ('key' in e.data ? resolve(e.data.key ?? null) : fallback()))
    w.onerror = () => done(fallback)
    try {
      // Copies, so the AudioBuffer stays usable here.
      const channels: Float32Array[] = []
      for (let c = 0; c < buf.numberOfChannels; c++) channels.push(buf.getChannelData(c).slice())
      w.postMessage({ channels, sampleRate: buf.sampleRate }, channels.map((c) => c.buffer as ArrayBuffer))
    } catch {
      done(fallback)
    }
  })
}
