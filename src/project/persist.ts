import { DEFAULT_MASTER, emptyPads, newProject, useStore, type MasterFx, type Cut, type Project, type Song } from '../store'
import { storage } from '../platform/storage'
import { decode } from '../audio/load'

/** Stems split before stems were grouped: find their song by name and group them. */
function linkOldStems(project: Project) {
  const PARTS: Record<string, NonNullable<Song['stem']>> = { drums: 'drums', bass: 'bass', vocals: 'vocals', 'melody & rest': 'other' }
  for (const s of project.songs) {
    if (s.stemOf) continue
    const m = /^(.*) \((drums|bass|vocals|melody & rest)\)$/.exec(s.name)
    if (!m) continue
    const parent = project.songs.find((p) => p !== s && !p.stemOf && !/\((drums|bass|vocals|melody & rest)\)$/.test(p.name) && (p.name === m[1] || p.name.startsWith(m[1])))
    if (!parent) continue
    s.stemOf = parent.id
    s.stem = PARTS[m[2]]
    s.name = `${parent.name.split(' - ')[0]} (${m[2]})`
  }
}

/** Bring the saved project back (or move the old single-song project over), then keep saving. */
export async function restore() {
  const st = useStore.getState()
  let project = await storage.loadProject()
  if (!project) project = await migrateLegacy()
  if (!project) return
  st.set({ busy: 'Opening your project…' })
  linkOldStems(project)
  project.kit ??= { pads: Array(16).fill(null) }
  project.patterns ??= []
  // Older projects: Muffle became the Tone knob, and new master controls start neutral.
  const old = project.master as Partial<MasterFx> & { muffle?: number }
  project.master = { ...DEFAULT_MASTER, ...old, tone: old.tone ?? -(old.muffle ?? 0) }
  delete (project.master as { muffle?: number }).muffle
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
    const { detectKey } = await import('../audio/key')
    for (const song of missing) {
      const key = detectKey(media[song.id].buffer)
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

export function startAutosave() {
  guardTabs()
  useStore.subscribe((s, prev) => {
    if (stale) return
    // Audio: save new songs' files, delete removed ones.
    if (s.media !== prev.media || s.project.songs !== prev.project.songs) {
      const ids = new Set(s.project.songs.map((x) => x.id))
      for (const id of Object.keys(s.media)) if (s.media[id].blob !== prev.media[id]?.blob) storage.saveAudio(id, s.media[id].blob)
      for (const song of prev.project.songs) if (!ids.has(song.id)) storage.deleteAudio(song.id)
    }
    if (s.project === prev.project) return
    clearTimeout(timer)
    timer = setTimeout(() => !stale && storage.saveProject(useStore.getState().project), 600)
  })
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
