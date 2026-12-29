import * as Tone from 'tone'
import { soundOfPad, useStore, type Id, type SoundSettings } from '../store'
import { makeMaster, sliceBuffer } from './sounds'

/**
 * The live audio engine (Tone.js). Pads of any song can be played; each pad's sound
 * is its song + cut settings combined (see project/sound.ts).
 */
let master: ReturnType<typeof makeMaster> | null = null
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

type Voice = { player: Tone.Player; panner: Tone.Panner; sig: string }
const voices = new Map<string, Voice>()

/** Turn a cut + its settings into the buffer that plays. Replaced by renderSound in phase 2. */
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

function voiceFor(songId: Id, pad: number): Voice | null {
  const st = useStore.getState()
  const song = st.project.songs.find((s) => s.id === songId)
  const cut = song?.pads[pad]
  const media = st.media[songId]
  const sound = soundOfPad(st, songId, pad)
  if (!song || !cut || !media || !sound) return null
  const key = padKey(songId, pad)
  const sig = JSON.stringify([cut.start, cut.end, sound])
  const old = voices.get(key)
  if (old && old.sig === sig) return old
  old?.player.dispose()
  old?.panner.dispose()
  const panner = new Tone.Panner(sound.pan).connect(getMaster().input)
  const player = new Tone.Player(buildBuffer(media.buffer, cut.start, cut.end, sound)).connect(panner)
  player.playbackRate = Math.pow(2, sound.pitch / 12)
  player.volume.value = sound.gain
  const v = { player, panner, sig }
  voices.set(key, v)
  return v
}

/** Play a pad now (or at a scheduled time). */
export function trigger(songId: Id, pad: number, time?: number) {
  const v = voiceFor(songId, pad)
  if (!v) return
  const t = time ?? Tone.now()
  if (v.player.state === 'started') v.player.stop(t)
  v.player.start(t)
}

export function hit(songId: Id, pad: number) {
  wake().then(() => trigger(songId, pad))
  emit(padKey(songId, pad))
}

/** Gate mode: letting go of the pad stops it. */
export function release(songId: Id, pad: number) {
  const sound = soundOfPad(useStore.getState(), songId, pad)
  if (sound?.mode !== 'gate') return
  voices.get(padKey(songId, pad))?.player.stop()
}

// Keep the master effects in sync.
useStore.subscribe((s, prev) => {
  if (s.project.master !== prev.project.master) master?.apply(s.project.master)
})
