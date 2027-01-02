/**
 * Finding songs and drum packs to sample, and getting their audio.
 * - The Internet Archive: no key, no server, works in every version of the app. Only things whose
 *   license allows making something new from them are shown.
 * - YouTube and SoundCloud: searched by yt-dlp in the stems server, so not on a static host.
 */
import { isHtml, service } from './hosting'

export type Site = 'archive' | 'youtube' | 'soundcloud'
export type Kind = 'songs' | 'drums'
/** Where a song or kit came from (saved with it, to give credit). */
export type Origin = { url: string; by?: string; license?: string }
/** One search result. `id`: set on things of the Archive, which hold several files. */
export type Found = { id?: string; url: string; title: string; by: string; length?: number; license?: string }
/** One sound of an Archive thing. `listen` is a small version of it. */
export type FoundFile = { path: string; name: string; group?: string; length?: number; size: number; url: string; listen: string; zip?: boolean }

const ARCHIVE = 'https://archive.org'
const ROWS = 40
const MB = 1e6

/** The short name of a Creative Commons link, or null when it doesn't allow making something new. */
export function licenseName(link: string | undefined): string | null {
  if (!link) return null
  if (/publicdomain/i.test(link)) return 'Free'
  const kind = /licenses\/([a-z-]+)/i.exec(link)?.[1].toLowerCase()
  if (kind === 'publicdomain') return 'Free'
  if (!kind || !kind.startsWith('by') || kind.includes('nd')) return null
  return `CC ${kind.toUpperCase()}`
}
export function licenseHint(name: string): string {
  if (name === 'Free') return 'Listed as free to use, also without naming the artist'
  const rules = ['name the artist']
  if (name.includes('NC')) rules.push('not in music you sell')
  if (name.includes('SA')) rules.push('share your track under the same license')
  return `Free to sample: ${rules.join(', ')}`
}

const anyOf = (words: string[]) => `(${words.map((w) => `"${w}"`).join(' OR ')})`
const DRUMS = (() => {
  const words = anyOf(['drum kit', 'drum kits', 'drum samples', 'drum sounds', 'drum hits', 'drum machine', 'sample pack', 'one shots'])
  return `(title:${words} OR subject:${words})`
})()
const LICENSES = `licenseurl:(${['*publicdomain*', ...['by', 'by-sa', 'by-nc', 'by-nc-sa'].map((l) => `*licenses\\/${l}\\/*`)].join(' OR ')})`
const SPOKEN = ['librivoxaudio', 'podcasts', 'audio_religion', 'audio_islamic', 'radioprograms', 'oldtimeradio', 'audio_bookspoetry', 'audio_news', 'stream_only', 'hifidelity']
// Shop CDs that someone uploaded as "public domain": they aren't.
const SHOP_CDS = '(collection:samplecds AND licenseurl:*mark*)'

/** The Archive's search text for what was typed. */
export function archiveQuery(text: string, kind: Kind): string {
  const words = text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()
  const parts = ['mediatype:audio', LICENSES, `-collection:(${SPOKEN.join(' OR ')})`, `-${SHOP_CDS}`]
  if (kind === 'drums') parts.push(DRUMS)
  // Every word somewhere: the artist in one field and the style in another is fine.
  const fields = ['title', 'creator', 'subject', ...(kind === 'drums' ? ['description'] : [])]
  for (const w of words.split(' ').filter(Boolean)) parts.push(`(${fields.map((f) => `${f}:(${w})`).join(' OR ')})`)
  return parts.join(' AND ')
}

const first = (v: unknown): string => String((Array.isArray(v) ? v[0] : v) ?? '')

async function json(url: string, signal: AbortSignal | undefined, bad: string) {
  const res = await fetch(url, { signal }).catch((e) => {
    throw signal?.aborted ? e : new Error(bad)
  })
  if (!res.ok || isHtml(res)) throw new Error(bad)
  return res.json()
}

export async function search(site: Site, kind: Kind, text: string, signal?: AbortSignal): Promise<Found[]> {
  if (site !== 'archive') {
    const bad = 'The search needs the stems server. Start it with: docker compose -f stems/docker-compose.yml up -d --build'
    return json(service(`stems/search?site=${site}&q=${encodeURIComponent(text)}`), signal, bad)
  }
  const q = new URLSearchParams({ q: archiveQuery(text, kind), rows: String(ROWS), output: 'json' })
  for (const f of ['identifier', 'title', 'creator', 'licenseurl']) q.append('fl[]', f)
  q.append('sort[]', 'downloads desc')
  const data = await json(`${ARCHIVE}/advancedsearch.php?${q}`, signal, "The Internet Archive doesn't answer right now. Try again in a moment.")
  const out: Found[] = []
  for (const d of data.response?.docs ?? []) {
    const license = licenseName(first(d.licenseurl))
    if (license) out.push({ id: d.identifier, url: `${ARCHIVE}/details/${d.identifier}`, title: first(d.title) || d.identifier, by: first(d.creator), license })
  }
  return out
}

type ArchiveFile = { name: string; source?: string; original?: string; size?: string; length?: string; title?: string; private?: string }

const SOUND = /\.(wav|wave|mp3|ogg|oga|flac|m4a|aif|aiff)$/i
const READABLE = /\.(wav|wave|mp3|ogg|oga|flac|m4a)$/i

/** "04:29" or "264.71" → seconds. */
export function seconds(v: string | undefined): number | undefined {
  if (!v) return undefined
  const n = v.split(':').reduce((sum, x) => sum * 60 + Number(x), 0)
  return n > 0 ? n : undefined
}

const plain = (path: string) => (path.split('/').pop() ?? path).replace(/\.[a-z0-9]+$/i, '').replace(/[_\s]+/g, ' ').trim()

/** The sounds of an Archive thing: each once, in the best version that isn't too big. */
export function pickFiles(id: string, files: ArchiveFile[], kind: Kind): FoundFile[] {
  const link = (name: string) => `${ARCHIVE}/cors/${id}/${name.split('/').map(encodeURIComponent).join('/')}`
  const limit = kind === 'drums' ? 4 * MB : 60 * MB
  const size = (f: ArchiveFile) => Number(f.size) || 0
  const versions = new Map<string, ArchiveFile[]>()
  for (const f of files) {
    if (!SOUND.test(f.name) || f.private === 'true') continue
    const from = f.source === 'derivative' && f.original && SOUND.test(f.original) ? f.original : f.name
    versions.set(from, [...(versions.get(from) ?? []), f])
  }
  const out: FoundFile[] = []
  for (const [path, all] of versions) {
    const readable = all.filter((f) => READABLE.test(f.name))
    if (!readable.length) continue
    const rank = (f: ArchiveFile) => (f.source === 'derivative' ? [/\.flac$/i, /\.ogg$/i, /./].findIndex((r) => r.test(f.name)) + 1 : 0)
    const bySize = [...readable].sort((a, b) => size(a) - size(b))
    const best = [...readable].sort((a, b) => rank(a) - rank(b)).find((f) => size(f) <= limit) ?? bySize[0]
    const main = all.find((f) => f.name === path)
    const folders = path.split('/').slice(0, -1)
    out.push({
      path: best.name,
      name: main?.title || plain(path),
      ...(folders.length ? { group: folders[folders.length - 1] } : {}),
      length: all.map((f) => seconds(f.length)).find((n) => n !== undefined),
      size: size(best),
      url: link(best.name),
      listen: link(bySize[0].name),
    })
  }
  out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
  if (out.length || kind === 'songs') return out
  // Some packs are only a zip.
  return files
    .filter((f) => /\.zip$/i.test(f.name) && f.source !== 'derivative' && size(f) > 0 && size(f) < 200 * MB)
    .map((f) => ({ path: f.name, name: plain(f.name), size: size(f), url: link(f.name), listen: '', zip: true }))
}

export async function filesOf(id: string, kind: Kind, signal?: AbortSignal): Promise<FoundFile[]> {
  const data = await json(`${ARCHIVE}/metadata/${encodeURIComponent(id)}`, signal, "The Internet Archive doesn't answer right now. Try again in a moment.")
  return pickFiles(id, data.files ?? [], kind)
}

/** Download a file. `part` hears about every piece that arrives (bytes). */
export async function download(url: string, signal: AbortSignal, part: (bytes: number) => void): Promise<Blob> {
  const res = await fetch(url, { signal })
  if (!res.ok || !res.body || isHtml(res)) throw new Error('The download stopped halfway. Try again.')
  const pieces: BlobPart[] = []
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    pieces.push(value as Uint8Array<ArrayBuffer>)
    part(value.length)
  }
  return new Blob(pieces)
}
