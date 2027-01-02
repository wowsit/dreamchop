import { STATIC_HOST, isHtml, service } from '../platform/hosting'

/**
 * The Demucs model file (htdemucs as ONNX, MIT), loaded once and then kept by the browser.
 * One fixed version, checked before it is used.
 */
const URL_ = 'https://huggingface.co/timcsy/demucs-web-onnx/resolve/92e33df61cfc9eb820272aaa62d2ef6dcf4d950d/htdemucs_embedded.onnx'
const SHA256 = 'e5e425c17683f163a472462eb5f5a4ffcd11c31858d57fbd0833b012d8b88077'
const SIZE = 180534758
/** The web version has its own copy, in parts (GitHub Pages takes files up to 100 MB). See pages.yml. */
const PARTS = [0, 1, 2, 3].map((n) => service(`model/htdemucs-${n}.bin`))
export const MODEL_CACHE = 'dreamchop-model'

export async function loadModel(onProgress: (done: number) => void): Promise<Uint8Array> {
  const cache = await caches.open(MODEL_CACHE).catch(() => null) // private windows can lack it
  const kept = await cache?.match(URL_)
  if (kept) {
    const data = new Uint8Array(await kept.arrayBuffer())
    if (data.length === SIZE) return data
    await cache?.delete(URL_)
  }
  // Our own copy first: Hugging Face asks some browsers (LibreWolf) to prove they are human, which a download can't.
  const data = (STATIC_HOST && (await download(PARTS, onProgress))) || (await download([URL_], onProgress))
  if (!data) throw new Error("Couldn't load the stem splitter. Check your internet and try again.")
  await cache?.put(URL_, new Response(data)).catch(() => {}) // no room: it is loaded again next time
  return data
}

/** The model from one or more files, or null if they can't be loaded or aren't the right ones. */
async function download(urls: string[], onProgress: (done: number) => void): Promise<Uint8Array<ArrayBuffer> | null> {
  const data = new Uint8Array(SIZE)
  let at = 0
  try {
    for (const url of urls) {
      const res = await fetch(url)
      if (!res.ok || !res.body || isHtml(res)) return null
      const reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        data.set(value, at) // throws if it is too long
        at += value.length
        onProgress(at / SIZE)
      }
    }
  } catch {
    return null
  }
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return hash === SHA256 ? data : null
}
