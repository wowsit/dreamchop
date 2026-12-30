import { beforeEach, describe, expect, it } from 'vitest'
import { addHit, newPattern, updatePattern } from './patterns'
import { clipEvents } from './events'
import { addPatternClip } from './playlist'
import { playsInBlock } from './piano'
import { arr, makeSong, project, st, withSongs } from '../test/helpers'

const song = makeSong('s1', [{ start: 0, end: 0.5, sound: {} }])
beforeEach(() => withSongs([song], 90))

function block(reps: number) {
  const p = newPattern('s1') // 4 beats
  addHit(p, 0, 0)
  const id = addPatternClip(p, arr().tracks[0].id, 0)
  st().update((x) => {
    x.arrangements[0].clips[0].length = 4 * reps
  })
  return { p, clip: () => arr().clips.find((c) => c.id === id)! }
}

describe('note chance and mute in the playlist', () => {
  it('muted hits make no events', () => {
    const { p, clip } = block(4)
    updatePattern(p, (x) => void (x.hits[0].mute = true))
    expect(clipEvents(project(), arr(), clip())).toEqual([])
  })
  it('a chance hit is rolled per repetition, the same way every time (playback = export)', () => {
    const { p, clip } = block(32)
    updatePattern(p, (x) => void (x.hits[0].chance = 0.5))
    const starts = () => clipEvents(project(), arr(), clip()).map((e) => e.startBeat)
    const a = starts()
    expect(a).toEqual(starts())
    expect(a.length).toBeGreaterThan(4)
    expect(a.length).toBeLessThan(28)
    const h = project().patterns[0].hits[0]
    const expected = Array.from({ length: 32 }, (_, k) => k).filter((k) => playsInBlock(h, clip().id, k)).map((k) => k * 4)
    expect(a).toEqual(expected)
  })
})
