import { describe, expect, it } from 'vitest'
import { movedPart } from './Part'

const free = (t: number) => t
const part = { a: 2, b: 4 }

describe('picking a part', () => {
  it('drags out a new part in both directions', () => {
    expect(movedPart('out', null, 3, 5, 10, free)).toEqual({ a: 3, b: 5 })
    expect(movedPart('out', part, 5, 3, 10, free)).toEqual({ a: 3, b: 5 })
  })
  it('moves only the end that is dragged, by as much as the mouse', () => {
    expect(movedPart('start', part, 2.5, 3, 10, free)).toEqual({ a: 2.5, b: 4 })
    expect(movedPart('end', part, 4.5, 5.5, 10, free)).toEqual({ a: 2, b: 5 })
  })
  it('swaps the ends when one passes the other', () => {
    expect(movedPart('start', part, 2, 6, 10, free)).toEqual({ a: 4, b: 6 })
  })
  it('moves the whole part and keeps its length at the sides', () => {
    expect(movedPart('in', part, 3, 4, 10, free)).toEqual({ a: 3, b: 5 })
    expect(movedPart('in', part, 3, 30, 10, free)).toEqual({ a: 8, b: 10 })
    expect(movedPart('in', part, 3, -30, 10, free)).toEqual({ a: 0, b: 2 })
  })
  it('snaps the dragged end and stays in the sound', () => {
    expect(movedPart('end', part, 4, 5.2, 10, Math.round)).toEqual({ a: 2, b: 5 })
    expect(movedPart('out', null, 8, 20, 10, free)).toEqual({ a: 8, b: 10 })
  })
})
