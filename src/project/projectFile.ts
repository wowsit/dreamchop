import { useStore, type Project } from '../store'
import { decode } from '../audio/load'
import { download } from '../audio/render'
import { myBeats, type MyBeat } from './drums'
import { upgradeProject } from './upgrade'

/**
 * A whole project in one file to send to someone: the project (songs, pads, drum kits, beats,
 * playlist, mixer), every song's audio and the saved beats. A .dreamchop file is a plain zip.
 */

const st = () => useStore.getState()
const VERSION = 1

// ---------- tiny zip (stored, with CRC so other tools can open it too) ----------
const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(b: Uint8Array) {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function zip(files: { name: string; data: Uint8Array }[]): Blob {
  const enc = new TextEncoder()
  const parts: BlobPart[] = []
  const central: BlobPart[] = []
  let off = 0
  for (const f of files) {
    const name = enc.encode(f.name)
    const crc = crc32(f.data)
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true)
    lh.setUint16(4, 20, true)
    lh.setUint16(6, 0x0800, true) // names are UTF-8
    lh.setUint32(14, crc, true)
    lh.setUint32(18, f.data.length, true)
    lh.setUint32(22, f.data.length, true)
    lh.setUint16(26, name.length, true)
    parts.push(lh.buffer, name, f.data as Uint8Array<ArrayBuffer>)
    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true)
    ch.setUint16(4, 20, true)
    ch.setUint16(6, 20, true)
    ch.setUint16(8, 0x0800, true)
    ch.setUint32(16, crc, true)
    ch.setUint32(20, f.data.length, true)
    ch.setUint32(24, f.data.length, true)
    ch.setUint16(28, name.length, true)
    ch.setUint32(42, off, true)
    central.push(ch.buffer, name)
    off += 30 + name.length + f.data.length
  }
  const size = files.reduce((s, f) => s + 46 + new TextEncoder().encode(f.name).length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, off, true)
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' })
}

async function unzip(file: Blob): Promise<Map<string, Blob>> {
  const buf = new Uint8Array(await file.arrayBuffer())
  const dv = new DataView(buf.buffer)
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error("That file isn't a DreamChop project.")
  const out = new Map<string, Blob>()
  const dec = new TextDecoder()
  let p = dv.getUint32(eocd + 16, true)
  const count = dv.getUint16(eocd + 10, true)
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break
    const method = dv.getUint16(p + 10, true)
    const csize = dv.getUint32(p + 20, true)
    const nlen = dv.getUint16(p + 28, true)
    const xlen = dv.getUint16(p + 30, true)
    const clen = dv.getUint16(p + 32, true)
    const local = dv.getUint32(p + 42, true)
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nlen))
    p += 46 + nlen + xlen + clen
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true)
    const raw = buf.slice(start, start + csize)
    if (method === 0) out.set(name, new Blob([raw]))
    else if (method === 8) out.set(name, await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob())
  }
  return out
}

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
  const first = s.project.songs.find((x) => !x.stemOf && !x.drums && !x.sounds)?.name.split(' - ')[0]
  return { blob: zip(files), name: `${first ?? 'DreamChop project'}.dreamchop` }
}

/** Open a project file: it replaces the project that is open now (after asking). */
export async function openProject(file: Blob) {
  const files = await unzip(file)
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
    localStorage.setItem('dreamchop.myBeats', JSON.stringify([...mine, ...data.beats.filter((b) => !names.has(b.name))]))
  }
  useStore.setState({ project: data.project, media, songId: data.project.songs[0]?.id ?? null, kitOpen: false, selectedPad: null, editing: null, selectedClips: [], past: [], future: [], playhead: 0 })
}
