import * as Tone from 'tone'
import type { AutomationLane, AutomationParam, Track } from '../store'
import { useStore, currentArrangement } from '../store'
import { beatsToSeconds } from '../project/sound'
import { livePosition, onSchedule, playPlaylist, trackChain } from './transport'

/** Automation lanes on the Tone.js transport: linear between points, holding the ends. */

export const PARAMS: Record<AutomationParam, { label: string; min: number; max: number; def: number }> = {
  volume: { label: 'Volume', min: -30, max: 6, def: 0 },
  pan: { label: 'Pan', min: -1, max: 1, def: 0 },
  highCut: { label: 'Filter', min: 200, max: 20000, def: 20000 },
  saturation: { label: 'Saturation', min: 0, max: 1, def: 0 },
}

export const staticValue = (t: Track, p: AutomationParam): number =>
  p === 'volume' ? t.volume : p === 'pan' ? t.pan : p === 'saturation' ? t.fx.saturation : 20000

/** Value of a lane at a beat (points sorted by beat). */
export function valueAt(points: { beat: number; value: number }[], beat: number): number {
  if (!points.length) return NaN
  if (beat <= points[0].beat) return points[0].value
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (beat <= b.beat) return b.beat === a.beat ? b.value : a.value + ((b.value - a.value) * (beat - a.beat)) / (b.beat - a.beat)
  }
  return points[points.length - 1].value
}

const sorted = (l: AutomationLane) => [...l.points].sort((a, b) => a.beat - b.beat)

onSchedule(({ arr, bpm }) => {
  const tr = Tone.getTransport()
  const ids: number[] = []
  const jobs: { track: Track; lane: AutomationLane; pts: AutomationLane['points'] }[] = []
  for (const track of arr.tracks)
    for (const lane of track.automation ?? []) if (lane.points.length) jobs.push({ track, lane, pts: sorted(lane) })
  if (!jobs.length) return

  const param = (trackId: string, p: AutomationParam) => trackChain(trackId)?.params[p] as Tone.Param<any> | undefined
  const sec = (b: number) => beatsToSeconds(b, bpm)

  /** From a position: set the value there and ramp on to the next point. */
  const atPosition = (time: number, posSeconds: number) => {
    const beat = (posSeconds * bpm) / 60
    for (const j of jobs) {
      const prm = param(j.track.id, j.lane.param)
      if (!prm) continue
      prm.cancelScheduledValues(time)
      prm.setValueAtTime(valueAt(j.pts, beat), time)
      const next = j.pts.find((p) => p.beat > beat)
      if (next) prm.linearRampToValueAtTime(next.value, time + sec(next.beat - beat))
    }
  }

  for (const j of jobs)
    for (const p of j.pts)
      ids.push(
        tr.schedule((time) => {
          const prm = param(j.track.id, j.lane.param)
          if (!prm) return
          prm.setValueAtTime(p.value, time)
          const next = j.pts.find((q) => q.beat > p.beat)
          if (next) prm.linearRampToValueAtTime(next.value, time + sec(next.beat - p.beat))
        }, sec(p.beat)),
      )

  const restore = () => {
    const now = Tone.now()
    for (const j of jobs) {
      const prm = param(j.track.id, j.lane.param)
      if (!prm) continue
      prm.cancelScheduledValues(now)
      prm.setValueAtTime(staticValue(j.track, j.lane.param), now)
    }
  }
  const onStart = (time: number, offset: number) => atPosition(time, offset)
  const onLoop = (time: number) => atPosition(time, tr.loopStart as number)
  tr.on('start', onStart)
  tr.on('loop', onLoop)
  tr.on('stop', restore)

  // Editing a lane while playing: reschedule from the current position.
  let prevTracks = arr.tracks
  let rebuild: ReturnType<typeof setTimeout> | undefined
  const unsub = useStore.subscribe((s) => {
    const cur = currentArrangement(s).tracks
    if (cur === prevTracks) return
    const changed = cur.length !== prevTracks.length || cur.some((t, i) => t.automation !== prevTracks[i]?.automation)
    prevTracks = cur
    if (!changed || !s.playing) return
    clearTimeout(rebuild)
    rebuild = setTimeout(() => {
      if (useStore.getState().playing) playPlaylist(livePosition())
    }, 150)
  })

  return () => {
    clearTimeout(rebuild)
    unsub()
    tr.off('start', onStart)
    tr.off('loop', onLoop)
    tr.off('stop', restore)
    ids.forEach((id) => tr.clear(id))
    restore()
  }
})
