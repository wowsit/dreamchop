import { detectKey } from './key'

/** Finds the musical key off the main thread (same maths as detectKey, on copied samples). */
self.onmessage = (e: MessageEvent<{ channels: Float32Array[]; sampleRate: number }>) => {
  const { channels, sampleRate } = e.data
  try {
    const length = channels[0]?.length ?? 0
    // Workers have no AudioBuffer: detectKey only reads these fields.
    const buf = {
      numberOfChannels: channels.length,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (c: number) => channels[c],
    } as unknown as AudioBuffer
    ;(self as unknown as Worker).postMessage({ key: detectKey(buf) })
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ error: String(err) })
  }
}
