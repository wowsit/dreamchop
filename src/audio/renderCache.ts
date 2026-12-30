import { createStore, del, delMany, get, keys, set, clear, type UseStore } from 'idb-keyval'

/**
 * Rendered pad sounds kept in IndexedDB, so they survive a reload (the in-memory LRU in
 * renderSound.ts doesn't). Keys are exact strings (hash of the samples used + every render setting
 * + code version), so a hit is always the same sound. Writes happen in the background,
 * the total is capped (oldest go first) and every error just means "not cached".
 */

const MAX_BYTES = 200e6
/** Bigger renders aren't worth the disk space (a whole song stretched, say). */
const MAX_ENTRY_BYTES = 40e6
const INDEX = '__index'

export type Stored = { channels: Float32Array<ArrayBuffer>[]; sampleRate: number; rate: number; seconds: number }
type Entry = { bytes: number; t: number }

let db: UseStore | null | undefined
function store(): UseStore | null {
  if (db === undefined) {
    try {
      db = typeof indexedDB === 'undefined' ? null : createStore('dreamchop-renders', 'renders')
    } catch {
      db = null
    }
  }
  return db
}

// ---------- source fingerprint ----------

const prints = new WeakMap<AudioBuffer, Map<string, string>>()
/** Longer cuts aren't stored, so they aren't worth hashing. */
const MAX_HASH_SECONDS = 90

/**
 * Identity of exactly the samples a render reads (the same range sliceBuffer takes), so it is
 * the same after a reload (decoding is deterministic) and differs whenever the audio does,
 * unlike the per-session buffer number. Null when the cut is too long to bother.
 */
export function fingerprint(b: AudioBuffer, start: number, end: number): string | null {
  const sr = b.sampleRate
  const s0 = Math.max(0, Math.floor(start * sr))
  const e0 = Math.min(b.length, Math.floor(end * sr))
  if (e0 - s0 > MAX_HASH_SECONDS * sr) return null
  const id = `${s0}:${e0}`
  let per = prints.get(b)
  const known = per?.get(id)
  if (known) return known
  let h1 = 0x811c9dc5
  let h2 = 0x9747b28c
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c)
    const u = new Uint32Array(d.buffer, d.byteOffset, d.length)
    for (let i = s0; i < e0; i++) {
      const v = u[i]
      h1 = Math.imul(h1 ^ v, 0x01000193)
      h2 = Math.imul(h2 ^ v, 0x5bd1e995)
      h2 ^= h2 >>> 13
    }
  }
  const fp = `${sr}:${b.numberOfChannels}:${e0 - s0}:${(h1 >>> 0).toString(36)}.${(h2 >>> 0).toString(36)}`
  if (!per) prints.set(b, (per = new Map()))
  per.set(id, fp)
  return fp
}

// ---------- index (sizes and ages, for the cap) ----------

let index: Promise<Map<string, Entry>> | null = null
function loadIndex(s: UseStore): Promise<Map<string, Entry>> {
  if (!index) {
    index = (async () => {
      const saved = await get<[string, Entry][]>(INDEX, s).catch(() => undefined)
      const m = new Map(Array.isArray(saved) ? saved : [])
      // Entries written by another tab or left by an interrupted write: drop what the index doesn't know.
      const all = (await keys(s).catch(() => [])) as string[]
      const strays = all.filter((k) => k !== INDEX && !m.has(k))
      if (strays.length) delMany(strays, s).catch(() => {})
      return m
    })()
  }
  return index
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
function saveIndexSoon(s: UseStore) {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    loadIndex(s)
      .then((m) => set(INDEX, [...m], s))
      .catch(() => {})
  }, 2000)
}

// ---------- read / write ----------

export async function readRender(key: string): Promise<Stored | null> {
  const s = store()
  if (!s) return null
  try {
    const m = await loadIndex(s)
    const e = m.get(key)
    if (!e) return null
    const v = await get<Stored>(key, s)
    if (!v || !Array.isArray(v.channels) || !v.channels.length || !(v.channels[0] instanceof Float32Array)) {
      m.delete(key)
      del(key, s).catch(() => {})
      saveIndexSoon(s)
      return null
    }
    e.t = Date.now()
    saveIndexSoon(s)
    return v
  } catch {
    return null
  }
}

/** Write in the background, after the sound has started playing. */
export function writeRender(key: string, buffer: AudioBuffer, rate: number, seconds: number) {
  const s = store()
  if (!s) return
  const bytes = buffer.length * buffer.numberOfChannels * 4
  if (bytes > MAX_ENTRY_BYTES) return
  const later = (fn: () => void) =>
    typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 500)
  later(async () => {
    try {
      const m = await loadIndex(s)
      if (m.has(key)) return
      const channels: Float32Array<ArrayBuffer>[] = []
      for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c))
      // Make room first: oldest out.
      let total = 0
      for (const e of m.values()) total += e.bytes
      const gone: string[] = []
      for (const [k, e] of [...m].sort((a, b) => a[1].t - b[1].t)) {
        if (total + bytes <= MAX_BYTES) break
        total -= e.bytes
        m.delete(k)
        gone.push(k)
      }
      if (gone.length) await delMany(gone, s)
      await set(key, { channels, sampleRate: buffer.sampleRate, rate, seconds } satisfies Stored, s)
      m.set(key, { bytes, t: Date.now() })
      await set(INDEX, [...m], s)
    } catch {
      /* quota or a closed database: just not cached */
    }
  })
}

/** Forget every rendered sound (with "delete everything"). */
export async function clearRenders(): Promise<void> {
  const s = store()
  if (!s) return
  index = Promise.resolve(new Map())
  await clear(s).catch(() => {})
}
