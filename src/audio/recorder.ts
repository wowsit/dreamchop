import * as Tone from 'tone'
import { currentArrangement, songById, useStore, type Clip, type Id } from '../store'
import { beatToBar, beatsPerBar, beatsToSeconds, clipSound, padSound, secondsToBeats, soundSeconds } from '../project/sound'
import * as pl from '../project/playlist'
import { renderSound } from './renderSound'
import { heardPosition, onSchedule, playPlaylist, setCountInClick, startBeat, stopPlaylist, trackChain } from './transport'

/**
 * Record mode: play the pads while the playlist runs and every hit lands on a track as a clip.
 * A take (from Record to Stop) is one undo step. With the loop on, each pass adds a layer.
 */

let takeKey = ''
/** Pads being held down: their clip and where the press was heard. */
const held = new Map<string, { clipId: Id; beat: number; max: number }>()
/** Clips recorded in this run, put straight on the transport so they play on the next loop pass. */
let liveIds: number[] = []

// ---------- metronome ----------
let synth: Tone.Synth | null = null
function clickAt(time: number, accent: boolean) {
  if (!synth) {
    // Straight to the speakers, not through the master: the click is never exported.
    synth = new Tone.Synth({ oscillator: { type: 'sine' }, envelope: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.02 }, volume: -8 }).toDestination()
  }
  synth.triggerAttackRelease(accent ? 1760 : 1175, 0.03, time)
}

setCountInClick((time, i) => {
  const s = useStore.getState()
  const arr = currentArrangement(s)
  const bpb = Math.max(1, Math.round(beatsPerBar(beatToBar(arr, startBeat()).sig)))
  clickAt(time, i % bpb === 0)
})

onSchedule(({ arr, bpm }) => {
  liveIds.forEach((id) => Tone.getTransport().clear(id))
  liveIds = []
  const s = useStore.getState()
  if (!s.recording || !s.options.recClick) return
  const t = Tone.getTransport()
  const id = t.scheduleRepeat(
    (time) => {
      const beat = secondsToBeats(t.getSecondsAtTime(time), bpm)
      const { bar } = beatToBar(arr, beat + 0.001)
      clickAt(time, bar - Math.floor(bar) < 0.02)
    },
    beatsToSeconds(1, bpm),
    0,
  )
  return () => t.clear(id)
})

// When playback stops, the take is over.
useStore.subscribe((s, prev) => {
  if (prev.playing && !s.playing) {
    liveIds.forEach((id) => Tone.getTransport().clear(id))
    liveIds = []
    held.clear()
    if (takeKey) useStore.getState().endGesture()
    takeKey = ''
  }
})

// ---------- record / stop ----------
export async function toggleRecording() {
  const st = useStore.getState()
  if (st.recording) return stopPlaylist()
  const arr = currentArrangement(st)
  const loop = arr.loop.on && arr.loop.end > arr.loop.start ? arr.loop : null
  // With the loop on, record inside it (from the playhead if it is already in there).
  const from = loop ? (st.playhead >= loop.start && st.playhead < loop.end ? st.playhead : loop.start) : st.playhead
  takeKey = `take-${Date.now()}`
  st.endGesture()
  useStore.setState({ recording: true, selectedClips: [] })
  const bpb = beatsPerBar(beatToBar(arr, from).sig)
  await playPlaylist(from, { countIn: Math.round(st.options.recCountIn * bpb) })
}

/** The beat a press at this moment belongs to, or null during the count-in. */
function pressBeat(): number | null {
  const s = useStore.getState()
  if (!s.recording || !s.playing) return null
  if (s.countIn > 1) return null
  // Pressed on the last count-in beat: you meant the first beat.
  return s.countIn === 1 ? startBeat() : heardPosition()
}

export function recordPress(songId: Id, pad: number) {
  const raw = pressBeat()
  if (raw === null) return
  const s = useStore.getState()
  const arr = currentArrangement(s)
  const song = songById(s, songId)
  const cut = song?.pads[pad]
  const track = arr.tracks.find((t) => t.id === s.recTrack) ?? arr.tracks[0]
  if (!song || !cut || !track) return
  // Snap to the grid, then let some of your own timing back in (Feel).
  const snapped = pl.snap(Math.max(0, raw))
  let beat = snapped + (raw - snapped) * s.options.recFeel
  const loop = arr.loop.on && arr.loop.end > arr.loop.start ? arr.loop : null
  if (loop && beat >= loop.end - 1e-6) beat -= loop.end - loop.start
  beat = Math.max(0, beat)
  const secs = soundSeconds(cut.end - cut.start, padSound(song, pad), song.bpm, s.project.bpm)
  // Like a beat machine: a new hit of the same pad cuts the one before it on this track.
  s.update((p) => {
    const a = p.arrangements.find((x) => x.id === p.arrangementId)
    for (const c of a?.clips ?? []) {
      if (c.trackId === track.id && c.songId === songId && c.pad === pad && c.start < beat - 1e-6 && c.start + c.length > beat) c.length = beat - c.start
    }
  }, takeKey)
  const id = pl.addClip(songId, pad, track.id, beat, secs, takeKey)
  held.set(`${songId}:${pad}`, { clipId: id, beat: raw, max: secondsToBeats(secs, s.project.bpm) })
  if (loop) scheduleLive(id)
}

export function recordRelease(songId: Id, pad: number) {
  const h = held.get(`${songId}:${pad}`)
  held.delete(`${songId}:${pad}`)
  const s = useStore.getState()
  if (!h || !s.recording || !s.options.recHold) return
  const arr = currentArrangement(s)
  let len = heardPosition() - h.beat
  if (len < 0 && arr.loop.on) len += arr.loop.end - arr.loop.start
  len = Math.min(h.max, Math.max(0.125, len))
  s.update((p) => {
    const a = p.arrangements.find((x) => x.id === p.arrangementId)
    const c = a?.clips.find((x) => x.id === h.clipId)
    if (c) c.length = len
  }, takeKey)
}

/** Put a just-recorded clip on the running transport, so the next loop pass plays it. */
async function scheduleLive(clipId: Id) {
  const s = useStore.getState()
  const p = s.project
  const arr = currentArrangement(s)
  const clip = arr.clips.find((c) => c.id === clipId)
  const song = clip && songById(s, clip.songId)
  const cut = song?.pads[clip!.pad]
  const media = clip && s.media[clip.songId]
  if (!clip || !song || !cut || !media) return
  const sound = clipSound(p, arr, clip)
  const r = await renderSound(media.buffer, cut, sound, song.bpm, p.bpm)
  if (!useStore.getState().recording) return
  const id = Tone.getTransport().schedule((time) => {
    const st = useStore.getState()
    const c: Clip | undefined = currentArrangement(st).clips.find((x) => x.id === clipId)
    const chain = c && trackChain(c.trackId)
    if (!c || !chain) return // undone or deleted meanwhile
    const panner = new Tone.Panner(sound.pan).connect(chain.input)
    const player = new Tone.Player(r.buffer).connect(panner)
    player.playbackRate = r.rate
    player.volume.value = sound.gain
    const dur = Math.min(beatsToSeconds(c.length, st.project.bpm), r.seconds - c.offset) * r.rate
    if (dur <= 0.001) return
    player.onstop = () => {
      player.dispose()
      panner.dispose()
    }
    player.start(time, c.offset * r.rate, dur)
  }, beatsToSeconds(clip.start, p.bpm))
  liveIds.push(id)
}
