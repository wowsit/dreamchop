import { emptyPads, newProject, useStore, type Cut, type Project } from '../store'
import { storage } from '../platform/storage'
import { decode } from '../audio/load'
import { upgradeProject } from './upgrade'

/** Bring the saved project back (or move the old single-song project over), then keep saving. */
export async function restore() {
  const st = useStore.getState()
  let project = await storage.loadProject()
  if (!project) project = await migrateLegacy()
  if (!project) return
  st.set({ busy: 'Opening your project…' })
  upgradeProject(project)
  const media: Record<string, { blob: Blob; buffer: AudioBuffer }> = {}
  for (const song of project.songs) {
    const blob = await storage.loadAudio(song.id)
    if (!blob) continue
    try {
      media[song.id] = { blob, buffer: await decode(blob) }
    } catch {
      /* unreadable audio: the song stays, without sound */
    }
  }
  useStore.setState({ project, media, songId: project.songs[0]?.id ?? null, past: [], future: [], busy: null })
  // Songs from before key detection get their key now.
  const missing = project.songs.filter((x) => !x.key && !x.drums && media[x.id])
  if (missing.length) {
    // In a worker, so opening the app doesn't freeze while it listens.
    const { detectKeyAsync } = await import('../audio/keyAsync')
    for (const song of missing) {
      const key = await detectKeyAsync(media[song.id].buffer)
      if (key) useStore.setState((st) => ({ project: { ...st.project, songs: st.project.songs.map((x) => (x.id === song.id ? { ...x, key } : x)) } }))
    }
  }
}

let timer: ReturnType<typeof setTimeout> | undefined
/**
 * Only the newest tab saves. Two tabs would each save their own copy of the project over the
 * other's, so when DreamChop opens in another tab this one stops saving (and says so).
 */
let stale = false
function guardTabs() {
  if (typeof BroadcastChannel === 'undefined') return
  const ch = new BroadcastChannel('dreamchop-tabs')
  ch.onmessage = (e) => {
    if (e.data !== 'opened' || stale) return
    stale = true
    clearTimeout(timer)
    useStore.getState().fail('DreamChop was opened in another tab, so this tab stopped saving. Reload to work here again.')
  }
  ch.postMessage('opened')
}

function save() {
  timer = undefined
  if (!stale) void storage.saveProject(useStore.getState().project)
}
function flush() {
  if (timer === undefined) return
  clearTimeout(timer)
  save()
}

/** False once another tab took over saving. */
export const savingHere = () => !stale

/** Save everything and wait until it is stored (after another project was opened). */
export async function saveNow() {
  clearTimeout(timer)
  timer = undefined
  if (stale) return
  const { project, media } = useStore.getState()
  for (const song of project.songs) if (media[song.id]) await storage.saveAudio(song.id, media[song.id].blob)
  await storage.saveProject(project)
}

export function startAutosave() {
  guardTabs()
  useStore.subscribe((s, prev) => {
    if (stale) return
    // Audio: save new songs' files, delete removed ones.
    if (s.media !== prev.media || s.project.songs !== prev.project.songs) {
      const ids = new Set(s.project.songs.map((x) => x.id))
      for (const id of Object.keys(s.media)) if (s.media[id].blob !== prev.media[id]?.blob) storage.saveAudio(id, s.media[id].blob)
      const had = new Set(prev.project.songs.map((x) => x.id))
      for (const song of prev.project.songs) if (!ids.has(song.id)) storage.deleteAudio(song.id)
      // Undoing a delete brings a song back: its audio has to be stored again too.
      for (const id of ids) if (!had.has(id) && s.media[id] && s.media[id].blob === prev.media[id]?.blob) storage.saveAudio(id, s.media[id].blob)
    }
    if (s.project === prev.project) return
    clearTimeout(timer)
    timer = setTimeout(save, 600)
  })
  // Leaving the page (or switching away on a phone) saves the last change right away.
  if (typeof window === 'undefined') return
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush())
}

type Legacy = {
  name: string
  blob: Blob
  zone?: { start: number; end: number }
  cuts?: number[]
  picks?: ({ start: number; end: number } | null)[]
  pads?: { pitch: number; reverse: boolean; volume: number }[]
  bpm?: number
}

/** The old format had one song: turn it into a project with that song. */
async function migrateLegacy(): Promise<Project | null> {
  const old = (await storage.loadLegacy()) as Legacy | undefined
  if (!old?.blob) return null
  const p = newProject()
  const id = 'song-1'
  const buffer = await decode(old.blob).catch(() => null)
  if (!buffer) return null
  const pads = emptyPads()
  const chopStyle = useStore.getState().options.chopStyle
  if (chopStyle === 'pick' && old.picks) {
    old.picks.forEach((c, i) => {
      if (c && i < pads.length) pads[i] = { start: c.start, end: c.end, sound: soundOf(old.pads?.[i]) }
    })
  }
  p.bpm = old.bpm ?? 90
  p.songs.push({
    id,
    name: old.name,
    duration: buffer.duration,
    bpm: old.bpm ?? null,
    key: null,
    color: '#7c6cdc',
    sound: {},
    pads,
    section: old.zone ?? { start: 0, end: Math.min(10, buffer.duration) },
    sectionCuts: old.cuts ?? [],
  })
  await storage.saveAudio(id, old.blob)
  await storage.saveProject(p)
  await storage.clearLegacy()
  return p
}

function soundOf(pad?: { pitch: number; reverse: boolean; volume: number }): Cut['sound'] {
  if (!pad) return {}
  const s: Cut['sound'] = {}
  if (pad.pitch) s.pitch = pad.pitch
  if (pad.reverse) s.reverse = true
  if (pad.volume) s.gain = pad.volume
  return s
}
