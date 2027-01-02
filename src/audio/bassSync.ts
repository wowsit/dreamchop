import type { Id, Song } from '../project/types'
import { useStore } from '../store'
import { BASS_SR, renderBass } from './bassSynth'

/**
 * Keeps every bassline's audio in step with its notes, knobs and the tempo (also after undo and after
 * loading). The audio itself is never saved: an empty file stands in for it.
 */

const NO_FILE = new Blob()
const madeFrom = new Map<Id, string>()
/** While a knob turns, at most this often (ms). */
const EVERY = 70
let timer: ReturnType<typeof setTimeout> | undefined
let last = 0

const basses = (): Song[] => useStore.getState().project.songs.filter((s) => s.bass)
const sigOf = (s: Song, bpm: number) => JSON.stringify([s.bass!.notes, s.bass!.length, s.bass!.sound, s.bass!.p, bpm])

/** Make what changed right now. Export calls this, so the last turn of a knob is always in the file. */
export function syncBass() {
  clearTimeout(timer)
  timer = undefined
  last = performance.now()
  const { project, media } = useStore.getState()
  const made: Record<Id, { blob: Blob; buffer: AudioBuffer }> = {}
  for (const s of basses()) {
    const sig = sigOf(s, project.bpm)
    if (media[s.id] && madeFrom.get(s.id) === sig) continue
    madeFrom.set(s.id, sig)
    const data = renderBass(s.bass!, project.bpm)
    const buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: BASS_SR })
    buffer.copyToChannel(data, 0)
    made[s.id] = { blob: NO_FILE, buffer }
  }
  if (Object.keys(made).length) useStore.setState((s) => ({ media: { ...s.media, ...made } }))
}

/** Call once at start. */
export function startBassSync() {
  syncBass()
  useStore.subscribe((s, prev) => {
    if (timer !== undefined || (s.project.songs === prev.project.songs && s.project.bpm === prev.project.bpm && s.media === prev.media)) return
    const due = basses().some((x) => !s.media[x.id] || madeFrom.get(x.id) !== sigOf(x, s.project.bpm))
    if (due) timer = setTimeout(syncBass, Math.max(0, EVERY - (performance.now() - last)))
  })
}
