/**
 * Download audio from a link (YouTube, SoundCloud, ...). All link downloads go through here.
 * Now: Cobalt, reached through /cobalt on our own dev server (see vite.config.ts).
 * Later (Electron): swap this for a bundled yt-dlp; nothing else needs to change.
 */
import { STATIC_HOST, isHtml, service } from './hosting'

const friendly: Record<string, string> = {
  'error.api.link.invalid': "That link doesn't look right. Copy it straight from the address bar.",
  'error.api.link.unsupported': "That site isn't supported yet.",
  'error.api.content.video.unavailable': 'That video is private, removed, or blocked.',
  'error.api.content.too_long': 'That video is too long for the downloader.',
  'error.api.auth.key.missing': 'This Cobalt server needs an API key. Add COBALT_API_KEY to your .env file.',
  'error.api.auth.jwt.missing': 'This Cobalt server only works from its own website. Run your own copy (see README).',
  'error.api.youtube.login': 'YouTube wants a login for this one. Try another video.',
  'error.api.fetch.fail': "The downloader couldn't get that video. Try again or another link.",
}

/** Only the video itself: drop playlist / radio / time parts of YouTube links. */
function cleanLink(link: string): string {
  try {
    const u = new URL(link.trim())
    if (/(^|\.)youtube\.com$/.test(u.hostname) && u.searchParams.get('v')) return `https://www.youtube.com/watch?v=${u.searchParams.get('v')}`
    return u.toString()
  } catch {
    return link.trim()
  }
}

/** Try Cobalt first; if it fails (or isn't running), the backup downloader (yt-dlp in the stems server). */
export async function fetchFromLink(link: string): Promise<{ blob: Blob; name: string }> {
  if (STATIC_HOST) throw new Error("Song links don't work in the web version. Drop in a file instead.")
  const url = cleanLink(link)
  try {
    return await viaCobalt(url)
  } catch (first) {
    try {
      return await viaBackup(url)
    } catch {
      throw first
    }
  }
}

async function viaBackup(url: string): Promise<{ blob: Blob; name: string }> {
  const res = await fetch(service(`stems/download?url=${encodeURIComponent(url)}`))
  if (!res.ok || isHtml(res)) throw new Error('backup failed')
  const blob = await res.blob()
  if (blob.size === 0) throw new Error('backup empty')
  const cd = res.headers.get('content-disposition') ?? ''
  const m = /filename\*=utf-8''([^;]+)/i.exec(cd) ?? /filename="?([^";]+)"?/i.exec(cd)
  const name = (m ? decodeURIComponent(m[1]) : 'song.mp3').replace(/\.[a-z0-9]+$/i, '')
  return { blob, name }
}

async function viaCobalt(url: string): Promise<{ blob: Blob; name: string }> {
  let res: Response
  try {
    res = await fetch(service('cobalt/'), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, downloadMode: 'audio', audioFormat: 'mp3', audioBitrate: '320' }),
    })
  } catch {
    throw new Error("Couldn't reach the downloader. Is Cobalt running?")
  }
  const data = isHtml(res) ? null : await res.json().catch(() => null)
  if (!data) throw new Error("Couldn't reach the downloader. Is Cobalt running? (see README)")

  if (data.status === 'error') {
    const code: string = data.error?.code ?? ''
    throw new Error(friendly[code] ?? `The downloader said no (${code || 'unknown error'}).`)
  }

  let fileUrl: string | undefined
  if (data.status === 'tunnel' || data.status === 'redirect') fileUrl = data.url
  else if (data.status === 'picker') fileUrl = data.audio ?? data.picker?.[0]?.url
  if (!fileUrl) throw new Error("The downloader couldn't make an audio file from that link.")

  // Tunnel links live on the Cobalt server: fetch them through our proxy to avoid CORS trouble.
  const u = new URL(fileUrl)
  const viaProxy = u.pathname.startsWith('/tunnel') ? service(`cobalt${u.pathname}${u.search}`) : fileUrl
  const fileRes = await fetch(viaProxy)
  if (!fileRes.ok || isHtml(fileRes)) throw new Error('The download stopped halfway. Try again.')
  const blob = await fileRes.blob()
  // YouTube sometimes hands the downloader an empty stream (it blocks some music videos).
  if (blob.size === 0) throw new Error('YouTube blocked the download of this video. Try another upload of the same song (e.g. a lyric or "Topic" version).')
  const name = String(data.filename ?? 'song.mp3').replace(/\.[a-z0-9]+$/i, '')
  return { blob, name }
}
