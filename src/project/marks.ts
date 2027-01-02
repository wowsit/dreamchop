import { useStore } from '../store'
import type { Cut, Id, Project, Song } from './types'

/**
 * Markers on a sound: places to remember while you listen. Parts, cuts and "Slice by markers" go to
 * them. They belong to the song (seconds), so the pad chooser and Chop show the same ones. A part made
 * of pieces (`joined`) has its own, counted in its pieces; `find` says where that part is.
 */
const NONE: number[] = []
export const marksOf = (song: Song, cut?: Cut | null): number[] => (cut?.joined ? cut.marks : song.marks) ?? NONE

type Find = (p: Project) => Cut | null | undefined

export function setMarks(songId: Id, marks: number[], key?: string, find?: Find) {
  useStore.getState().update((p) => {
    const song = p.songs.find((s) => s.id === songId)
    if (!song) return
    const cut = find?.(p as Project)
    const at = cut?.joined ? cut : song
    if (marks.length) at.marks = marks
    else delete at.marks
  }, key)
}

/** A new marker, unless there is one right there already. */
export function addMark(songId: Id, t: number, find?: Find) {
  const p = useStore.getState().project
  const song = p.songs.find((s) => s.id === songId)
  if (!song) return
  const old = marksOf(song, find?.(p))
  if (!old.some((m) => Math.abs(m - t) < 0.005)) setMarks(songId, [...old, t].sort((a, b) => a - b), undefined, find)
}

/** The nearest of `times` within `reach` of t, or null. */
export function nearest(times: number[], t: number, reach: number): number | null {
  let best: number | null = null
  for (const m of times) if (Math.abs(m - t) < (best === null ? reach : Math.abs(best - t))) best = m
  return best
}
