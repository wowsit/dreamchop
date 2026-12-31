import type { Arrangement, Project } from './types'

/** Beats per bar. */
export const BPB = 4
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
/** A deep copy of plain project data. */
export const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))
/** The playlist that is open, also inside an update(). */
export const arrOf = <P extends Pick<Project, 'arrangements' | 'arrangementId'>>(p: P): Arrangement => p.arrangements.find((a) => a.id === p.arrangementId) ?? p.arrangements[0]
