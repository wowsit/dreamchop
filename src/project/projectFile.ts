import { openable, useStore, type Project } from '../store'
import { decode } from '../audio/load'
import { download } from '../audio/render'
import { MY_KEY, myBeats, type MyBeat } from './drums'
import { upgradeProject } from './upgrade'
import { unzip, zip } from './zip'
import { remember } from './remember'

/**
 * A whole project in one file to send to someone: the project (songs, pads, drum kits, beats,
 * playlist, mixer), every song's audio and the saved beats. A .dreamchop file is a plain zip.
 */

const st = () => useStore.getState()
const VERSION = 1

// ---------- export / open ----------
export async function exportProject() {
  const { blob, name } = await packProject()
  download(blob, name)
}

/** The project file (and a name for it). */
export async function packProject(): Promise<{ blob: Blob; name: string }> {
  const s = st()
  const enc = new TextEncoder()
  const files: { name: string; data: Uint8Array }[] = [
    { name: 'project.json', data: enc.encode(JSON.stringify({ app: 'DreamChop', version: VERSION, project: s.project, beats: myBeats() })) },
  ]
  for (const song of s.project.songs) {
    const m = s.media[song.id]
    if (m) files.push({ name: `audio/${song.id}`, data: new Uint8Array(await m.blob.arrayBuffer()) })
  }
  const first = s.project.songs.find((x) => !x.stemOf && !x.drums && !x.sounds && !x.bass)?.name.split(' - ')[0]
  return { blob: zip(files), name: `${first ?? 'DreamChop project'}.dreamchop` }
}

/** Open a project file: it replaces the project that is open now (after asking). */
export async function openProject(file: Blob) {
  const files = new Map((await unzip(file, "That file isn't a DreamChop project.")).map((f) => [f.name, f.data]))
  const json = files.get('project.json')
  if (!json) throw new Error("That file isn't a DreamChop project.")
  const data = JSON.parse(await json.text()) as { app?: string; project: Project; beats?: MyBeat[] }
  if (data.app !== 'DreamChop' || !Array.isArray(data.project?.songs)) throw new Error("That file isn't a DreamChop project.")
  // Files from older versions miss parts (Kit, takes, …): fill them in so they open like new ones.
  upgradeProject(data.project)
  const media: Record<string, { blob: Blob; buffer: AudioBuffer }> = {}
  for (const song of data.project.songs) {
    const blob = files.get(`audio/${song.id}`)
    if (!blob) continue
    try {
      media[song.id] = { blob, buffer: await decode(blob) }
    } catch {
      /* unreadable audio: the song stays, without sound */
    }
  }
  // Saved beats from the file join yours (yours win on the same name).
  if (data.beats?.length) {
    const mine = myBeats()
    const names = new Set(mine.map((b) => b.name))
    remember(MY_KEY, [...mine, ...data.beats.filter((b) => !names.has(b.name))])
  }
  useStore.setState({ project: data.project, media, songId: openable(data.project.songs)[0]?.id ?? null, bass: null, kitOpen: false, selectedPad: null, editing: null, selectedClips: [], past: [], future: [], playhead: 0 })
}
