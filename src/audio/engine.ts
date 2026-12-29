import * as Tone from 'tone'
import { soundOfPad, useStore, type Id, type SoundSettings } from '../store'
import { combine, resolvePad } from '../project/sound'
import type { SoundPatch } from '../project/types'
import { makeMaster, sliceBuffer } from './sounds'
import { renderSound, type Rendered } from './renderSound'

/**
 * The live audio engine (Tone.js). Pads of any song can be played; each pad's sound
 * is its song + cut settings combined (see project/sound.ts).
 */
let master: ReturnType<typeof makeMaster> | null = null
/** The master if it exists already (does not create it). */
export const peekMaster = () => master
const listeners = new Set<(key: string) => void>()

export const padKey = (songId: Id, pad: number) => `${songId}:${pad}`

/** UI can listen for pad hits to make them bounce. */
export function onHit(cb: (key: string) => void) {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}
export const emit = (key: string) => listeners.forEach((l) => l(key))

export function getMaster() {
  if (!master) master = makeMaster(useStore.getState().project.master)
  return master
}

export async function wake() {
  if (Tone.getContext().state !== 'running') await Tone.start()
  getMaster()
}

// ---------- pad voices ----------

/** A pad's player. The rendered buffer arrives asynchronously (renderSound caches it). */
type Voice = { sig: string; panner: Tone.Panner; player: { buffer: Tone.ToneAudioBuffer; rate: number; vol: Tone.Volume; last: { src: Tone.ToneBufferSource; end: number } | null } | null; ready: Promise<void>; token: number; dead: boolean }
const voices = new Map<string, Voice>()

/** Quick slice + fades, no stretching (sync). Kept for callers that need an instant buffer. */
export function buildBuffer(buf: AudioBuffer, start: number, end: number, s: SoundSettings): AudioBuffer {
  const out = sliceBuffer(buf, start, end, s.reverse)
  const sr = out.sampleRate
  const fi = Math.min(out.length, Math.floor(s.fadeIn * sr))
  const fo = Math.min(out.length, Math.floor(s.fadeOut * sr))
  for (let c = 0; c < out.numberOfChannels; c++) {
    const d = out.getChannelData(c)
    for (let i = 0; i < fi; i++) d[i] *= i / fi
    for (let i = 0; i < fo; i++) d[d.length - 1 - i] *= i / fo
  }
  return out
}

/** The rendered sound of a pad (song + cut, plus an optional clip-level patch). */
export function getSound(songId: Id, pad: number, extra?: SoundPatch): Promise<Rendered> {
  const st = useStore.getState()
  const r = resolvePad(st.project, songId, pad)
  const media = r && st.media[r.song.id]
  if (!r || !media) return Promise.reject(new Error('No sound on this pad'))
  const sound = combine(...r.patches, extra)
  return renderSound(media.buffer, r.cut, sound, r.song.bpm, st.project.bpm)
}

function disposeVoice(v: Voice) {
  v.dead = true
  stopVoice(v)
  v.player?.vol.dispose()
  v.panner.dispose()
}

/** Stop what a pad is playing (at a time, or now). */
function stopVoice(v: Voice, at?: number) {
  const last = v.player?.last
  if (!last) return
  const t = at ?? Tone.now()
  if (last.end > t) {
    last.src.stop(t)
    last.end = t
  }
}

/**
 * Every hit gets its own source: a shared player would move the stop of the previous hit when the
 * next one is scheduled, so hits would ring over each other. A new hit cuts the previous one.
 */
function startVoice(v: Voice, at: number, duration?: number) {
  const pl = v.player!
  stopVoice(v, at)
  // A tiny fade when a sound is cut off (by the next hit or the clip end): no click.
  const src = new Tone.ToneBufferSource({ url: pl.buffer, playbackRate: pl.rate, fadeIn: 0.002, fadeOut: 0.008 }).connect(pl.vol)
  src.onended = () => src.dispose()
  src.start(at)
  const natural = at + pl.buffer.duration / pl.rate
  const end = duration !== undefined && isFinite(duration) ? Math.min(natural, at + Math.max(0.01, duration)) : natural
  if (end < natural) src.stop(end)
  pl.last = { src, end }
}

function voiceFor(songId: Id, pad: number): Voice | null {
  const st = useStore.getState()
  const r = resolvePad(st.project, songId, pad)
  const sound = soundOfPad(st, songId, pad)
  if (!r || !st.media[r.song.id] || !sound) return null
  const { song, cut } = r
  const key = padKey(songId, pad)
  // Gain and pan are live; everything else needs a new render.
  const { gain, pan, mode, ...rest } = sound
  void mode
  const sig = JSON.stringify([cut.start, cut.end, rest, song.bpm, st.project.bpm, st.media[song.id].buffer.length])
  const old = voices.get(key)
  if (old && old.sig === sig) {
    old.panner.pan.value = pan
    if (old.player) old.player.vol.volume.value = gain
    return old
  }
  if (old) disposeVoice(old)
  const panner = new Tone.Panner({ pan: pan, channelCount: 2 }).connect(getMaster().input)
  const v: Voice = { sig, panner, player: null, ready: Promise.resolve(), token: 0, dead: false }
  v.ready = getSound(songId, pad).then(({ buffer, rate }) => {
    if (v.dead) return
    v.player = { buffer: new Tone.ToneAudioBuffer(buffer), rate, vol: new Tone.Volume(gain).connect(panner), last: null }
  })
  v.ready.catch(() => {
    if (voices.get(key) === v) voices.delete(key)
  })
  voices.set(key, v)
  return v
}

/** Play a pad now (or at a scheduled time). Plays as soon as its sound is rendered. */
export function trigger(songId: Id, pad: number, time?: number, duration?: number) {
  const v = voiceFor(songId, pad)
  if (!v) return
  const t = time ?? Tone.now()
  const token = ++v.token
  const play = (at: number) => {
    const player = v.player
    if (!player || v.dead || token !== v.token) return
    startVoice(v, at, duration)
  }
  if (v.player) play(t)
  else v.ready.then(() => play(Math.max(t, Tone.now())), () => {})
}

export function hit(songId: Id, pad: number) {
  wake().then(() => trigger(songId, pad))
  emit(padKey(songId, pad))
}

/** Gate mode: letting go of the pad stops it. */
/** Let go of a pad: gate pads stop. With force (recording with "hold for length"), any pad stops. */
export function release(songId: Id, pad: number, force = false) {
  const sound = soundOfPad(useStore.getState(), songId, pad)
  if (sound?.mode !== 'gate' && !force) return
  const v = voices.get(padKey(songId, pad))
  if (!v) return
  v.token++ // cancels a start that is still waiting for its render
  stopVoice(v)
}

// Pre-render pads when a song's sound, pads or the project tempo change, so the first hit is fast.
let prewarmTimer: ReturnType<typeof setTimeout> | undefined
const dirty = new Set<Id>()
function prewarm() {
  const st = useStore.getState()
  for (const id of dirty) {
    const song = st.project.songs.find((s) => s.id === id)
    if (!song || !st.media[id]) continue
    song.pads.forEach((c, i) => {
      if (c) getSound(id, i).catch(() => {})
    })
  }
  dirty.clear()
}

// Keep the master effects in sync.
useStore.subscribe((s, prev) => {
  if (s.project.master !== prev.project.master) master?.apply(s.project.master)
  const tempoChanged = s.project.bpm !== prev.project.bpm
  if (s.project.songs !== prev.project.songs || s.media !== prev.media || tempoChanged) {
    for (const song of s.project.songs) {
      const before = prev.project.songs.find((p) => p.id === song.id)
      if (tempoChanged || before !== song || s.media[song.id] !== prev.media[song.id]) dirty.add(song.id)
    }
    clearTimeout(prewarmTimer)
    prewarmTimer = setTimeout(prewarm, 300)
  }
})

/** Stop every pad that is sounding (e.g. clicking on an empty spot). */
export function stopAllPads() {
  for (const v of voices.values()) {
    v.token++
    stopVoice(v)
  }
}
