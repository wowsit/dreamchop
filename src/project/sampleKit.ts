import { openSong } from './open'
import { KIT_ID, SONG_COLORS, emptyPads, useStore, type Cut, type Id, type Song } from '../store'
import { wavBlob } from '../audio/render'
import { roleOfName } from './drumRoles'
import { ROLES } from './drumPresets'
import { uid } from './sound'
import { unzip } from './zip'

/**
 * Uploaded drum kits: one-shot sounds (files, a folder or a .zip) put one after another into one
 * piece of audio. The kit is a song: its first sounds go on its pads, and every sound is in its
 * sound list, to drag onto any of its pads or onto the Kit.
 */

const st = () => useStore.getState()
const SR = 44100
const GAP = 0.05
/** Longest part of a sound that is kept (one-shots are short; loops get cut). */
const MAX_SOUND = 6
const MAX_SOUNDS = 300
const AUDIO = /\.(wav|wave|mp3|ogg|oga|flac|m4a|aac|aif|aiff|webm|opus)$/i

export type KitSound = { name: string; start: number; end: number; group?: string }

/** A sound's folder ("Kick", "Hi Hat" …), when it sits in one below the kit's own folder. */
const folderOf = (path: string) => {
  const parts = path.split(/[\/]/).slice(0, -1)
  return parts.length >= 2 ? parts[parts.length - 1] : parts.length === 1 && !/kit|pack|drum/i.test(parts[0]) ? parts[0] : undefined
}
/** The drum part of a sound: from its name, or else from its folder. */
export const roleOfSound = (s: { name: string; group?: string }) => roleOfName(s.name) ?? roleOfName(s.group)

type Named = { name: string; data: Blob }

const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path
const cleanName = (path: string) =>
  baseName(path)
    .replace(AUDIO, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const skip = (path: string) => /(^|[\\/])(__MACOSX|\.)/.test(path) || baseName(path).startsWith('._')

/** All the audio files in what was picked or dropped (zips are opened). */
export async function collect(files: File[]): Promise<Named[]> {
  const out: Named[] = []
  for (const f of files) {
    const path = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name
    if (/\.zip$/i.test(f.name)) out.push(...(await unzip(f, "That zip file can't be read.", (name) => !name.endsWith('/') && !skip(name) && AUDIO.test(name), MAX_SOUNDS)))
    else if (AUDIO.test(f.name) && !skip(path)) out.push({ name: path, data: f })
    if (out.length >= MAX_SOUNDS) break
  }
  return out.slice(0, MAX_SOUNDS)
}

/** Files from a drop, folders included. */
export async function droppedFiles(dt: DataTransfer): Promise<File[]> {
  const entries = [...dt.items].map((it) => it.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x)
  if (!entries.length) return [...dt.files]
  const out: File[] = []
  const walk = async (e: FileSystemEntry, path: string): Promise<void> => {
    if (e.isFile) {
      const f = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej))
      Object.defineProperty(f, 'webkitRelativePath', { value: path + f.name })
      out.push(f)
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader()
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej))
        if (!batch.length) break
        for (const c of batch) await walk(c, `${path}${e.name}/`)
      }
    }
  }
  for (const e of entries) await walk(e, '')
  return out
}

/** Decodes the sounds, puts them one after another and makes the kit. Returns its id. */
export async function importDrumKit(files: File[], name?: string, from?: Song['from']): Promise<Id | null> {
  const named = await collect(files)
  if (!named.length) throw new Error('No sounds found (use wav, mp3, ogg or flac files, or a zip of them).')
  const ctx = new OfflineAudioContext(2, 1, SR)
  const decoded: { name: string; data: AudioBuffer }[] = []
  for (const n of named) {
    try {
      decoded.push({ name: n.name, data: await ctx.decodeAudioData(await n.data.arrayBuffer()) })
    } catch {
      /* not audio the browser can read: skipped */
    }
  }
  if (!decoded.length) throw new Error("These sounds can't be read by the browser.")
  // Sounds sorted by folder and name, like in a file browser.
  decoded.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const lens = decoded.map((d) => Math.min(d.data.duration, MAX_SOUND))
  const total = lens.reduce((s, l) => s + l + GAP, GAP)
  const out = new AudioBuffer({ numberOfChannels: 2, length: Math.ceil(total * SR), sampleRate: SR })
  const sounds: KitSound[] = []
  let at = GAP
  decoded.forEach((d, i) => {
    const b = d.data
    const n = Math.round(lens[i] * b.sampleRate)
    for (let c = 0; c < 2; c++) {
      const src = b.getChannelData(Math.min(c, b.numberOfChannels - 1))
      const dst = out.getChannelData(c)
      const off = Math.round(at * SR)
      const step = b.sampleRate / SR
      const m = Math.min(Math.round(n / step), dst.length - off)
      for (let j = 0; j < m; j++) dst[off + j] = src[Math.min(src.length - 1, Math.floor(j * step))]
      // Short fade at a cut end so it doesn't click.
      if (d.data.duration > MAX_SOUND) for (let j = 0; j < 400 && j < m; j++) dst[off + m - 1 - j] *= j / 400
    }
    const group = folderOf(d.name)
    sounds.push({ name: cleanName(d.name), start: at, end: at + lens[i], ...(group ? { group } : {}) })
    at += lens[i] + GAP
  })
  // Pads: one sound per drum part first (kick, snare, clap, hats …), then the rest in order.
  const pads = emptyPads()
  const used = new Set<number>()
  let slot = 0
  for (const r of ROLES) {
    const k = sounds.findIndex((s, i) => !used.has(i) && roleOfSound(s) === r.role)
    if (k >= 0 && slot < pads.length) {
      used.add(k)
      pads[slot++] = cutOf(sounds[k])
    }
  }
  sounds.forEach((s, i) => {
    if (!used.has(i) && slot < pads.length) pads[slot++] = cutOf(s)
  })
  const kitName = name ?? (commonFolder(named.map((n) => n.name)) || files[0]?.name.replace(/\.zip$/i, '') || 'Drum kit')
  const id = uid()
  st().update((p) => {
    p.songs.push({
      id,
      name: kitName,
      duration: out.duration,
      bpm: null,
      key: null,
      color: SONG_COLORS[p.songs.length % SONG_COLORS.length],
      sound: {},
      pads,
      section: { start: 0, end: out.duration },
      sectionCuts: [],
      sounds,
      ...(from ? { from } : {}),
    })
  })
  useStore.setState((s) => ({ media: { ...s.media, [id]: { blob: wavBlob(out), buffer: out } } }))
  openSong(id)
  return id
}

/** A pad from a sound; "Sound 01" in the Kick folder is called "Kick Sound 01". */
const cutOf = (s: KitSound): Cut => ({ start: s.start, end: s.end, name: !roleOfName(s.name) && s.group ? `${s.group} ${s.name}` : s.name, sound: {} })

function commonFolder(paths: string[]): string {
  const dirs = paths.map((p) => p.split(/[\\/]/).slice(0, -1))
  if (!dirs.length || !dirs[0].length) return ''
  return dirs[0][0] && dirs.every((d) => d[0] === dirs[0][0]) ? dirs[0][0] : ''
}


/** Put a kit sound on a pad: on the kit's own pads, or on the Kit (which holds any song). */
export function soundToPad(kitId: Id, index: number, bank: Id, slot: number): boolean {
  const s = st()
  const kit = s.project.songs.find((x) => x.id === kitId)
  const snd = kit?.sounds?.[index]
  if (!kit || !snd) return false
  if (bank !== KIT_ID && bank !== kitId) return false
  st().update((p) => {
    if (bank === KIT_ID) p.kit.pads[slot] = { songId: kitId, pad: 0, linked: false, cut: cutOf(snd) }
    else {
      const song = p.songs.find((x) => x.id === bank)
      if (song) song.pads[slot] = cutOf(snd)
    }
  })
  st().set({ selectedPad: slot })
  return true
}
