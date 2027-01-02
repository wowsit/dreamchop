import { DEFAULT_MASTER, PAD_COUNT, newArrangement, newTrack, type MasterFx, type Project, type TrackFx, type Song } from '../store'
import { NO_FX } from './sound'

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

/** Pad lists are always PAD_COUNT long (missing slots are empty pads). */
function fillPads<T>(pads: (T | null)[] | undefined): (T | null)[] {
  const out = Array.isArray(pads) ? pads : []
  while (out.length < PAD_COUNT) out.push(null)
  return out
}

/**
 * Bring a project from any older version up to date, in place: fills in what older projects miss
 * (Kit, takes, arrangement parts), drops retired master effects and groups old stems. Used both
 * when restoring from browser storage and when opening a project file. A project that is already
 * up to date stays exactly as it is.
 */
export function upgradeProject(project: Project): Project {
  project.version = 3
  if (typeof project.bpm !== 'number' || !(project.bpm > 0)) project.bpm = 90
  for (const s of project.songs) {
    s.sound ??= {}
    s.pads = fillPads(s.pads)
    s.section ??= { start: 0, end: Math.min(10, s.duration || 10) }
    s.sectionCuts ??= []
    s.key ??= null
    s.bpm ??= null
    if (s.bass) {
      const b = s.bass
      b.notes ??= []
      b.length = b.length > 0 ? b.length : 8
      b.sound ??= '808'
      b.p = { tone: 0.45, drive: 0.3, length: 0.75, glide: 0.45, ...(b.p as Partial<typeof b.p>) }
      b.kick ??= {}
      b.duck = { bass: 0, chop: 0, time: 0.18, ...(b.duck as Partial<typeof b.duck>) }
      b.idea ??= { wild: 0.3, seed: 1 }
      b.locks ??= []
    }
  }
  linkOldStems(project)
  project.kit ??= { pads: [] }
  project.kit.pads = fillPads(project.kit.pads)
  project.patterns ??= []
  for (const pat of project.patterns) pat.hits ??= []
  // Older projects carry retired master effects (and Muffle); only the volume is still used.
  const old = (project.master ?? {}) as Partial<MasterFx>
  project.master = { ...DEFAULT_MASTER, volume: old.volume ?? 0 }
  if (!Array.isArray(project.arrangements) || !project.arrangements.length) project.arrangements = [newArrangement('Arrangement 1')]
  for (const a of project.arrangements) {
    const fresh = newArrangement(a.name ?? 'Arrangement')
    a.id ??= fresh.id
    a.name ??= fresh.name
    a.tracks ??= fresh.tracks
    a.tracks.forEach((t, i) => {
      const nt = newTrack(i + 1)
      t.id ??= nt.id
      t.name ??= nt.name
      t.color ??= nt.color
      t.volume ??= 0
      t.pan ??= 0
      t.mute ??= false
      t.solo ??= false
      t.fx ??= structuredClone(NO_FX)
      for (const k of Object.keys(NO_FX) as (keyof TrackFx)[]) if (t.fx[k] === undefined) Object.assign(t.fx, { [k]: structuredClone(NO_FX[k]) })
      t.automation ??= []
    })
    a.clips ??= []
    a.clipSounds ??= {}
    a.markers ??= []
    if (!a.timeSigs?.length) a.timeSigs = fresh.timeSigs
    a.loop ??= fresh.loop
  }
  if (!project.arrangements.some((a) => a.id === project.arrangementId)) project.arrangementId = project.arrangements[0].id
  return project
}
