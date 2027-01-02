import { chopPeriod, type Heard } from '../project/bass'
import { bassKey, type BassKey } from '../project/bassIdeas'
import { clipEvents } from '../project/events'
import { NOTE_NAMES } from '../project/notes'
import { beatsToSeconds, clipSound, resolveClip, resolvePad, secondsToBeats, soundSeconds } from '../project/sound'
import { currentArrangement, newArrangement, useStore } from '../store'
import type { Arrangement, Bass, Clip, Song } from '../project/types'
import { renderEvent } from './eventSound'
import { detectKeyAsync } from './keyAsync'
import { fftInPlace, getFft, mono } from './onsets'

/** What the Bass window plays and shows: the chop, the beat and the bass as loops of the line's length. Also listens to the chop. */

const SR = 44100
const st = () => useStore.getState()

/** The chop as a clip that starts at 0: its cut-up clip if it has one, else the plain pad. */
export function chopClip(chop: Bass['chop']): { clip: Clip; sounds: Arrangement['clipSounds'] } | null {
  const s = st()
  if (!chop) return null
  const arr = currentArrangement(s)
  const placed = chop.clip ? arr.clips.find((c) => c.id === chop.clip) : undefined
  if (placed) return { clip: { ...placed, trackId: 'chop', start: 0 }, sounds: { [placed.soundRef]: arr.clipSounds[placed.soundRef] ?? {} } }
  if (!resolvePad(s.project, chop.songId, chop.pad)) return null
  const clip: Clip = { id: 'bass-chop', trackId: 'chop', songId: chop.songId, pad: chop.pad, start: 0, length: 1, offset: 0, soundRef: 'bass-chop' }
  const r = resolveClip(s.project, clip)!
  const arr0 = { ...arr, clipSounds: {} }
  clip.length = secondsToBeats(soundSeconds(r.cut.end - r.cut.start, clipSound(s.project, arr0, clip), r.song.bpm, s.project.bpm), s.project.bpm)
  return { clip, sounds: {} }
}

/** A little playlist with only this bass, its chop and its beat, one turn long. */
function stage(song: Pick<Song, 'id'> & { bass?: Pick<Bass, 'chop' | 'kick' | 'length'> }): Arrangement {
  const bass = song.bass!
  const clips: Clip[] = []
  const chop = chopClip(bass.chop)
  if (chop) {
    const every = chopPeriod(chop.clip.length)
    for (let at = 0; at < bass.length - 1e-6; at += every) clips.push({ ...chop.clip, id: `chop-${at}`, start: at, length: Math.min(every, chop.clip.length, bass.length - at) })
  }
  const pat = st().project.patterns.find((p) => p.id === bass.kick.pattern)
  if (pat) clips.push({ id: 'beat', trackId: 'beat', songId: pat.bank, pad: 0, patternId: pat.id, start: 0, length: bass.length, offset: 0, soundRef: 'beat' })
  clips.push({ id: 'bass', trackId: 'bass', songId: song.id, pad: 0, start: 0, length: bass.length, offset: 0, soundRef: 'bass' })
  return { ...newArrangement('bass'), clips, clipSounds: chop?.sounds ?? {} }
}

/** Add up the events of some clips into one buffer that loops: what rings past the end comes round to the start. */
async function mix(arr: Arrangement, clips: Clip[], beats: number): Promise<AudioBuffer> {
  const { project } = st()
  const n = Math.max(1, Math.round(beatsToSeconds(beats, project.bpm) * SR))
  const out = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: SR })
  const to = [out.getChannelData(0), out.getChannelData(1)]
  const evs = clips.flatMap((c) => clipEvents(project, arr, c))
  const ready = await Promise.all(evs.map((e) => renderEvent(e).catch(() => null)))
  evs.forEach((e, i) => {
    const r = ready[i]
    if (!r) return
    const len = Math.min(beatsToSeconds(e.lengthBeats, project.bpm), r.seconds - e.offset)
    if (len <= 0.001) return
    const step = (r.rate * r.buffer.sampleRate) / SR
    const from = Math.round(beatsToSeconds(e.startBeat, project.bpm) * SR)
    const m = Math.floor(len * SR)
    const first = e.offset * r.rate * r.buffer.sampleRate
    const fi = Math.max(1, (e.fadeIn || 0.002) * SR)
    const fo = Math.max(1, (e.fadeOut || 0.008) * SR)
    const gain = Math.pow(10, e.sound.gain / 20)
    for (let c = 0; c < 2; c++) {
      const src = r.buffer.getChannelData(Math.min(c, r.buffer.numberOfChannels - 1))
      const g = gain * Math.min(1, c ? 1 + e.sound.pan : 1 - e.sound.pan)
      const d = to[c]
      for (let j = 0; j < m; j++) {
        const x = first + j * step
        const k = Math.floor(x)
        if (k + 1 >= src.length) break
        const y = src[k] + (src[k + 1] - src[k]) * (x - k)
        d[(from + j) % n] += y * g * Math.min(1, j / fi, (m - j) / fo)
      }
    }
  })
  return out
}

export type Layer = 'chop' | 'beat' | 'bass'
export const LAYERS: Layer[] = ['chop', 'beat', 'bass']
/** What a layer is made of: it only needs mixing again when this changes. */
export function layerSig(song: Song, layer: Layer): string {
  const { project, media } = st()
  const arr = stage(song)
  const evs = arr.clips.filter((c) => c.trackId === layer).flatMap((c) => clipEvents(project, arr, c))
  return JSON.stringify([project.bpm, song.bass!.length, evs.map((e) => [e.song.id, media[e.song.id] ? idOf(media[e.song.id].buffer) : 0, e.cut, e.sound, e.startBeat, e.lengthBeats, e.offset, e.duck])])
}
const ids = new WeakMap<AudioBuffer, number>()
let nextId = 1
const idOf = (b: AudioBuffer) => {
  if (!ids.has(b)) ids.set(b, nextId++)
  return ids.get(b)!
}
const layers = new Map<string, Promise<AudioBuffer>>()
export function layerAudio(song: Song, layer: Layer): Promise<AudioBuffer> {
  const key = layer + layerSig(song, layer)
  let p = layers.get(key)
  if (!p) {
    const arr = stage(song)
    layers.set(key, (p = mix(arr, arr.clips.filter((c) => c.trackId === layer), song.bass!.length)))
    p.catch(() => layers.delete(key))
    if (layers.size > 8) layers.delete(layers.keys().next().value as string)
  }
  return p
}

// ---------- listening to the chop ----------

/** The root note in each half bar: the scale note whose chord is the loudest there. Notes: how loud each of the 12 is, per half bar. */
export function rootsOf(notes: ArrayLike<number>[], key: BassKey): number[] {
  const steps = key.scale === 'minor' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11]
  return notes.map((c) => {
    const total = Array.from(c).reduce((a, b) => a + b, 0)
    if (!total) return key.root
    let best = key.root
    let top = -1
    steps.forEach((s, i) => {
      const at = (k: number) => c[(key.root + steps[(i + k) % 7]) % 12]
      // The diminished chord is a bad place for a bass.
      const fifth = (steps[(i + 4) % 7] - s + 12) % 12
      const score = (at(0) * 1.15 + at(4) * 0.6 + at(2) * 0.55) * (fifth === 7 ? 1 : 0.7) * (i === 0 ? 1.08 : 1)
      if (score > top) {
        top = score
        best = (key.root + s) % 12
      }
    })
    return best
  })
}

/** How loud each of the 12 notes is between two times (bass and middle only). */
function notesBetween(x: Float32Array, sr: number, from: number, to: number): Float64Array {
  const n = 8192
  const f = getFft(n)
  const re = new Float32Array(n)
  const im = new Float32Array(n)
  const out = new Float64Array(12)
  const a = Math.round(from * sr)
  const b = Math.min(x.length, Math.round(to * sr))
  for (let s = a; s < b - n / 4; s += n / 2) {
    for (let i = 0; i < n; i++) re[i] = s + i < b ? x[s + i] * f.win[i] : 0
    fftInPlace(f, re, im)
    for (let k = Math.ceil((60 / sr) * n); k <= Math.floor((1000 / sr) * n); k++) {
      const hz = (k * sr) / n
      out[(((Math.round(12 * Math.log2(hz / 440)) + 69) % 12) + 12) % 12] += Math.hypot(re[k], im[k]) / Math.sqrt(hz)
    }
  }
  return out
}

/** Where something deep hits (kicks), in seconds. */
export function deepHits(x: Float32Array, sr: number): number[] {
  const a = 1 - Math.exp((-2 * Math.PI * 110) / sr)
  const hop = Math.round(sr * 0.01)
  const level: number[] = []
  let l1 = 0
  let l2 = 0
  let sum = 0
  for (let i = 0; i < x.length; i++) {
    l1 += (x[i] - l1) * a
    l2 += (l1 - l2) * a
    sum += l2 * l2
    if (i % hop === hop - 1) {
      level.push(Math.sqrt(sum / hop))
      sum = 0
    }
  }
  const top = Math.max(0, ...level)
  if (top < 0.01) return []
  const out: number[] = []
  for (let i = 0; i < level.length; i++) {
    const before = i < 2 ? 0 : Math.min(level[i - 1], level[i - 2], level[i - 3] ?? level[i - 2])
    const peak = Math.max(level[i], level[i + 1] ?? 0, level[i + 2] ?? 0)
    if (peak < top * 0.45 || peak - before < top * 0.3) continue
    const t = (i * hop) / sr
    if (!out.length || t - out[out.length - 1] > 0.15) out.push(t)
  }
  return out
}

const shiftKey = (key: string, by: number) => {
  const k = bassKey(key)
  return `${NOTE_NAMES[(((k.root + Math.round(by)) % 12) + 12) % 12]} ${k.scale}`
}

/** Listen to a chop as it plays at this tempo: its key, its root notes and its kicks. */
export async function listen(chop: Bass['chop'], bars: number | null, key?: string): Promise<Heard> {
  const c = chopClip(chop)
  if (!c) return { key: null, roots: [], kicks: [], beats: 8 }
  const { project } = st()
  const every = chopPeriod(c.clip.length)
  const arr: Arrangement = { ...newArrangement('listen'), clips: [c.clip], clipSounds: c.sounds }
  const audio = await mix(arr, [{ ...c.clip, length: Math.min(c.clip.length, every) }], every)
  const ev = clipEvents(project, arr, c.clip)[0]
  // The whole song says more about the key than a short chop, so it counts if it is known.
  const own = ev?.song.key && bassKeyOk(ev.song.key) ? shiftKey(ev.song.key, ev.sound.pitch) : await detectKeyAsync(audio)
  const x = mono(audio)
  const k = bassKey(key ?? own)
  const half = beatsToSeconds(2, project.bpm)
  const notes: Float64Array[] = []
  for (let t = 0; t < audio.duration - 0.05; t += half) notes.push(notesBetween(x, SR, t, Math.min(audio.duration, t + half)))
  const once = rootsOf(notes, k)
  const hits = [...new Set(deepHits(x, SR).map((t) => Math.round(secondsToBeats(t, project.bpm) * 4) / 4))].filter((b) => b < every)
  const length = bars ? bars * 4 : 32
  const roots = Array.from({ length: length / 2 }, (_, i) => once[Math.floor(((i * 2) % every) / 2)] ?? k.root)
  const kicks: number[] = []
  for (let at = 0; at < length; at += every) kicks.push(...hits.map((h) => at + h).filter((h) => h < length))
  return { key: own, roots, kicks, beats: every }
}
const bassKeyOk = (key: string) => /^[A-G][#b]? (major|minor)$/.test(key)

const heard = new Map<string, Promise<Heard>>()
/** The same, remembered: nothing is listened to twice. */
export function listenOnce(chop: Bass['chop'], bars: number | null, key?: string): Promise<Heard> {
  const { project, media } = st()
  const c = chopClip(chop)
  const evs = c ? clipEvents(project, { ...currentArrangement(st()), clipSounds: c.sounds }, c.clip) : []
  const sig = JSON.stringify([project.bpm, bars, key, evs.map((e) => [e.song.key, media[e.song.id] ? idOf(media[e.song.id].buffer) : 0, e.cut, e.sound, e.startBeat, e.lengthBeats, e.offset])])
  let p = heard.get(sig)
  if (!p) {
    heard.set(sig, (p = listen(chop, bars, key)))
    p.catch(() => heard.delete(sig))
    if (heard.size > 30) heard.delete(heard.keys().next().value as string)
  }
  return p
}
