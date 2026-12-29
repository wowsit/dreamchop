import * as Tone from 'tone'
import { currentArrangement, songById, useStore, type Id } from '../store'
import { beatsToSeconds, clipSound, secondsToBeats } from '../project/sound'
import { getMaster, wake } from './engine'
import { renderSound } from './renderSound'
import { makeTrackChain, type TrackChain } from './mixer'

/** Playlist playback on the Tone.js transport. Clips are players synced to the transport. */

const chains = new Map<Id, TrackChain>()
let voices: { player: Tone.Player; panner: Tone.Panner }[] = []
let token = 0
/** Where playback started, so Stop goes back there. */
let startedAt = 0

export const trackChain = (id: Id) => chains.get(id)
export const allTrackChains = () => chains

/**
 * Extra things to put on the transport each time the playlist is (re)scheduled,
 * e.g. automation. Each hook gets the arrangement and tempo and returns a cleanup.
 */
type Hook = (ctx: { arr: ReturnType<typeof currentArrangement>; bpm: number }) => (() => void) | void
const hooks = new Set<Hook>()
let cleanups: (() => void)[] = []
export function onSchedule(h: Hook) {
  hooks.add(h)
  return () => {
    hooks.delete(h)
  }
}

function syncChains() {
  const arr = currentArrangement(useStore.getState())
  const ids = new Set(arr.tracks.map((t) => t.id))
  for (const [id, c] of chains) if (!ids.has(id)) (c.dispose(), chains.delete(id))
  for (const t of arr.tracks) {
    const c = chains.get(t.id)
    if (c) c.update(t)
    else chains.set(t.id, makeTrackChain(t, getMaster().input))
  }
}

function clearVoices() {
  for (const v of voices) {
    v.player.unsync()
    v.player.dispose()
    v.panner.dispose()
  }
  voices = []
}

/** Render every clip's sound and put it on the transport. */
async function schedule() {
  const my = ++token
  const s = useStore.getState()
  const p = s.project
  const arr = currentArrangement(s)
  syncChains()
  const jobs = arr.clips.map(async (clip) => {
    const song = songById(s, clip.songId)
    const cut = song?.pads[clip.pad]
    const media = s.media[clip.songId]
    if (!song || !cut || !media) return null
    const sound = clipSound(p, arr, clip)
    const r = await renderSound(media.buffer, cut, sound, song.bpm, p.bpm)
    return { clip, sound, r }
  })
  const ready = await Promise.all(jobs)
  if (my !== token) return false
  clearVoices()
  for (const x of ready) {
    if (!x) continue
    const chain = chains.get(x.clip.trackId)
    if (!chain) continue
    const panner = new Tone.Panner(x.sound.pan).connect(chain.input)
    const player = new Tone.Player(x.r.buffer).connect(panner)
    player.playbackRate = x.r.rate
    player.volume.value = x.sound.gain
    // Offset and duration are in buffer time; the clip's are in played time.
    const offset = x.clip.offset * x.r.rate
    const dur = Math.min(beatsToSeconds(x.clip.length, p.bpm), x.r.seconds - x.clip.offset) * x.r.rate
    if (dur <= 0.001) continue
    player.sync().start(beatsToSeconds(x.clip.start, p.bpm), offset, dur)
    voices.push({ player, panner })
  }
  cleanups.forEach((c) => c())
  cleanups = []
  for (const h of hooks) {
    const c = h({ arr, bpm: p.bpm })
    if (c) cleanups.push(c)
  }
  return true
}

function applyLoop() {
  const s = useStore.getState()
  const arr = currentArrangement(s)
  const t = Tone.getTransport()
  t.loop = arr.loop.on && arr.loop.end > arr.loop.start
  t.loopStart = beatsToSeconds(arr.loop.start, s.project.bpm)
  t.loopEnd = beatsToSeconds(arr.loop.end, s.project.bpm)
}

export async function playPlaylist(fromBeat?: number) {
  await wake()
  const s = useStore.getState()
  const t = Tone.getTransport()
  t.stop()
  t.bpm.value = s.project.bpm
  const from = fromBeat ?? s.playhead
  startedAt = from
  if (!(await schedule())) return
  applyLoop()
  t.start('+0.05', beatsToSeconds(from, s.project.bpm))
  useStore.setState({ playing: true })
}

export function stopPlaylist() {
  Tone.getTransport().stop()
  useStore.setState({ playing: false, playhead: startedAt })
}

export function togglePlaylist() {
  return useStore.getState().playing ? stopPlaylist() : playPlaylist()
}

/** Move the playhead (restarts playback there if playing). */
export function seek(beat: number) {
  const b = Math.max(0, beat)
  if (useStore.getState().playing) playPlaylist(b)
  else useStore.setState({ playhead: b })
}

/** The live position in beats (reads the transport while playing). */
export function livePosition(): number {
  const s = useStore.getState()
  if (!s.playing) return s.playhead
  return secondsToBeats(Tone.getTransport().seconds, s.project.bpm)
}

// Keep playback in sync with edits.
let pending: ReturnType<typeof setTimeout> | undefined
useStore.subscribe((s, prev) => {
  if (s.project === prev.project && s.media === prev.media) return
  syncChains()
  if (s.project.bpm !== prev.project.bpm) Tone.getTransport().bpm.value = s.project.bpm
  if (!s.playing) return
  const a = currentArrangement(s)
  const b = currentArrangement(prev)
  const changed =
    a.clips !== b.clips || a.clipSounds !== b.clipSounds || s.project.songs !== prev.project.songs || s.project.bpm !== prev.project.bpm || a.tracks.length !== b.tracks.length
  if (a.loop !== b.loop) applyLoop()
  if (!changed) return
  clearTimeout(pending)
  pending = setTimeout(() => {
    if (useStore.getState().playing) playPlaylist(livePosition())
  }, 150)
})
