import { useStore } from '../store'
import { heardPosition, playPlaylist, stopPlaylist } from './transport'
import { isPreviewing, patternPosition, previewAlone, runningPatternId, togglePatternPlay } from './recorder'

/**
 * Clicking an empty spot pauses whatever plays (the playlist or a take); clicking an empty spot
 * again carries on from there. Starting playback any other way forgets the pause.
 */
let paused: { kind: 'take'; id: string; beat: number; alone: boolean } | { kind: 'playlist'; beat: number } | null = null
let resuming = false

export function backgroundPause() {
  const s = useStore.getState()
  if (s.recording) return
  if (s.playing) {
    if (isPreviewing()) {
      paused = { kind: 'take', id: runningPatternId()!, beat: patternPosition() ?? 0, alone: previewAlone() }
      stopPlaylist()
    } else {
      const beat = heardPosition()
      paused = { kind: 'playlist', beat }
      stopPlaylist()
      useStore.setState({ playhead: beat })
    }
    return
  }
  const p = paused
  if (!p) return
  paused = null
  resuming = true
  const go = p.kind === 'take' ? (s.patternId === p.id ? togglePatternPlay(p.beat, p.alone) : Promise.resolve()) : playPlaylist(p.beat)
  void Promise.resolve(go).finally(() => (resuming = false))
}

useStore.subscribe((s, prev) => {
  if (s.playing && !prev.playing && !resuming) paused = null
  if (s.patternId !== prev.patternId && paused?.kind === 'take') paused = null
})
