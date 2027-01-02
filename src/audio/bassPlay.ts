import * as Tone from 'tone'
import { create } from 'zustand'
import { songById, useStore } from '../store'
import type { Id, Song } from '../project/types'
import { LAYERS, layerAudio, layerSig, type Layer } from './bassMix'
import { BASS_SR, renderBass } from './bassSynth'
import { syncBass } from './bassSync'
import { getMaster, stopAllPads, wake } from './engine'
import { stopPlaylist } from './transport'

/** Plays the Bass window: chop, beat and bass as three loops that start together. An edit swaps its loop in place. */

type Player = { playing: Id | null; quiet: Record<Layer, boolean>; toggle: (l: Layer) => void }
export const useBassPlay = create<Player>((set, get) => ({
  playing: null,
  /** Switched off in the window (only for listening here). */
  quiet: { chop: false, beat: false, bass: false },
  toggle: (l) => {
    const quiet = { ...get().quiet, [l]: !get().quiet[l] }
    set({ quiet })
    running?.gains[l].gain.rampTo(quiet[l] ? 0 : 1, 0.03)
  },
}))

type Loop = { sig: string; src: Tone.ToneBufferSource }
type Run = { id: Id; t0: number; seconds: number; bpm: number; gains: Record<Layer, Tone.Gain>; loops: Partial<Record<Layer, Loop>> }
let running: Run | null = null
let token = 0

const song = (id: Id): Song | null => songById(useStore.getState(), id)
const source = (buffer: AudioBuffer, to: Tone.Gain, fadeIn: number) => new Tone.ToneBufferSource({ url: new Tone.ToneAudioBuffer(buffer), loop: true, fadeIn, fadeOut: 0.02 }).connect(to)
const drop = (l: Loop | undefined, at: number) => {
  if (!l) return
  l.src.onended = () => l.src.dispose()
  l.src.stop(at)
}

export async function playBass(id: Id) {
  stopBass()
  const my = ++token
  await wake()
  syncBass()
  const s = song(id)
  if (!s?.bass) return
  if (useStore.getState().playing) stopPlaylist()
  stopAllPads()
  useBassPlay.setState({ playing: id })
  const sigs = LAYERS.map((l) => layerSig(s, l))
  const audio = await Promise.all(LAYERS.map((l) => layerAudio(s, l)))
  if (my !== token) return
  const t0 = Tone.now() + 0.06
  const { quiet } = useBassPlay.getState()
  const gains = Object.fromEntries(LAYERS.map((l) => [l, new Tone.Gain(quiet[l] ? 0 : 1).connect(getMaster().input)])) as Run['gains']
  running = { id, t0, seconds: audio[0].duration, bpm: useStore.getState().project.bpm, gains, loops: {} }
  LAYERS.forEach((l, i) => {
    const src = source(audio[i], gains[l], 0)
    src.start(t0)
    running!.loops[l] = { sig: sigs[i], src }
  })
}

export function stopBass() {
  token++
  const r = running
  running = null
  if (useBassPlay.getState().playing) useBassPlay.setState({ playing: null })
  if (!r) return
  const at = Tone.now() + 0.01
  for (const l of LAYERS) drop(r.loops[l], at)
  setTimeout(() => LAYERS.forEach((l) => r.gains[l].dispose()), 200)
}
export const toggleBass = (id: Id) => (useBassPlay.getState().playing === id ? stopBass() : void playBass(id))

/** Where the loop is, in beats as heard (null = not playing). */
export function bassPosition(): number | null {
  const r = running
  if (!r) return null
  const ctx = Tone.getContext().rawContext as AudioContext
  const t = Tone.immediate() - (ctx.outputLatency || ctx.baseLatency || 0) - r.t0
  return t < 0 ? 0 : ((t % r.seconds) * r.bpm) / 60
}

// An edit while it plays: only the loops that changed are made again, and take over at the same place.
let timer: ReturnType<typeof setTimeout> | undefined
async function follow() {
  timer = undefined
  const r = running
  const s = r && song(r.id)
  if (!r) return
  if (!s?.bass) return stopBass()
  const length = (s.bass.length * 60) / useStore.getState().project.bpm
  // Another tempo or length: from the start again.
  if (Math.abs(length - r.seconds) > 0.002) return void playBass(r.id)
  for (const l of LAYERS) {
    const sig = layerSig(s, l)
    if (r.loops[l]?.sig === sig) continue
    const audio = await layerAudio(s, l)
    if (running !== r) return
    const at = Tone.now() + 0.03
    const src = source(audio, r.gains[l], 0.02)
    drop(r.loops[l], at)
    src.start(at, (((at - r.t0) % r.seconds) + r.seconds) % r.seconds)
    r.loops[l] = { sig, src }
  }
}
useStore.subscribe((s, prev) => {
  if (!running) return
  if (s.playing && !prev.playing) return stopBass()
  if (s.project !== prev.project || s.media !== prev.media) timer ??= setTimeout(() => void follow(), 30)
})

/** Play one note of the bass now (a new note, or one being dragged). */
let heardNote: Tone.ToneBufferSource | null = null
export async function hearNote(id: Id, pitch: number) {
  // While the loop plays, the new note is heard in it.
  if (running) return
  await wake()
  const s = song(id)
  if (!s?.bass) return
  const data = renderBass({ ...s.bass, length: 1, notes: [{ id: 'x', beat: 0, length: 0.9, pitch, v: 0.9 }] }, 110)
  const buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: BASS_SR })
  buffer.copyToChannel(data, 0)
  if (heardNote && heardNote.state === 'started') heardNote.stop()
  const src = new Tone.ToneBufferSource({ url: new Tone.ToneAudioBuffer(buffer), fadeOut: 0.02 }).connect(getMaster().input)
  src.onended = () => src.dispose()
  heardNote = src
  src.start()
}
