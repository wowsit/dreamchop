/**
 * The Demucs model file (htdemucs as ONNX, MIT), loaded once and then kept by the browser.
 * One fixed version, checked before it is used.
 */
const URL_ = 'https://huggingface.co/timcsy/demucs-web-onnx/resolve/92e33df61cfc9eb820272aaa62d2ef6dcf4d950d/htdemucs_embedded.onnx'
const SHA256 = 'e5e425c17683f163a472462eb5f5a4ffcd11c31858d57fbd0833b012d8b88077'
const SIZE = 180534758
export const MODEL_CACHE = 'dreamchop-model'

export async function loadModel(onProgress: (done: number) => void): Promise<Uint8Array> {
  const cache = await caches.open(MODEL_CACHE).catch(() => null) // private windows can lack it
  const kept = await cache?.match(URL_)
  if (kept) {
    const data = new Uint8Array(await kept.arrayBuffer())
    if (data.length === SIZE) return data
    await cache?.delete(URL_)
  }
  const res = await fetch(URL_).catch(() => null)
  if (!res?.ok || !res.body) throw new Error("Couldn't load the stem splitter. Check your internet and try again.")
  const data = new Uint8Array(SIZE)
  let at = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (at + value.length > SIZE) throw new Error('The stem splitter file is damaged. Try again.')
    data.set(value, at)
    at += value.length
    onProgress(at / SIZE)
  }
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('')
  if (hash !== SHA256) throw new Error('The stem splitter file is damaged. Try again.')
  await cache?.put(URL_, new Response(data)).catch(() => {}) // no room: it is loaded again next time
  return data
}
