import { beforeEach, describe, expect, it } from 'vitest'
import { defaultSpots, fromOld, insertAt, moveColLine, moveRowLine, rowHeights, rowsOf, useDeck, type Spot } from './deck'

const ids = (s: Spot[]) => rowsOf(s).map((r) => r.map((x) => x.id))
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
const deck = () => useDeck.getState()
beforeEach(() => deck().reset())

describe('the rows fill the screen', () => {
  it('row heights add up to the room, and no row gets too small', () => {
    const spots = [...defaultSpots(), { id: 'mixer', w: 12, h: 1 }]
    const hs = rowHeights(spots, 720)
    expect(sum(hs) + 20).toBeCloseTo(720)
    expect(Math.min(...hs)).toBeCloseTo(120)
  })
  it('dragging a line moves it exactly that far, and only its two rows change', () => {
    const spots = [...defaultSpots(), { id: 'mixer', w: 12, h: 100 }]
    const before = rowHeights(spots, 920)
    const after = rowHeights(moveRowLine(spots, before, 0, 57), 920)
    expect(after[0]).toBeCloseTo(before[0] + 57)
    expect(after[1]).toBeCloseTo(before[1] - 57)
    expect(after[2]).toBeCloseTo(before[2])
    expect(rowHeights(moveRowLine(spots, before, 0, 9999), 920)[1]).toBeCloseTo(120)
  })
  it('dragging a side line shares the width between two windows', () => {
    const next = moveColLine(defaultSpots(), 'pads', 1.3)
    expect(next[0].w).toBeCloseTo(5.3)
    expect(next[1].w).toBeCloseTo(3.7)
    expect(ids(next)).toEqual(ids(defaultSpots()))
  })
})

describe('moving windows', () => {
  const s = defaultSpots()
  it('next to another one, or in a row of its own', () => {
    expect(ids(insertAt(s, s[0], 'playlist', 'r'))).toEqual([['padset', 'library'], ['playlist', 'pads']])
    expect(ids(insertAt(s, s[0], 'playlist', 'b'))).toEqual([['padset', 'library'], ['playlist'], ['pads']])
    expect(ids(insertAt(s, s[3], 'pads', 't'))).toEqual([['playlist'], ['pads', 'padset', 'library']])
    expect(ids(insertAt(s, s[2], 'pads', 'l'))).toEqual([['library', 'pads', 'padset'], ['playlist']])
  })
  it('a window floats and goes back to exactly its place', () => {
    const before = deck().spots
    deck().float('pads', { x: 5, y: 6, w: 400, h: 400 })
    expect(ids(deck().spots)).toEqual([['padset', 'library'], ['playlist']])
    deck().setFloat('pads', { x: 50, y: 60, w: 500, h: 400 })
    deck().dock('pads')
    expect(deck().spots).toEqual(before)
    expect(deck().floats).toEqual([])
  })
  it('an older saved layout keeps its rows and gives the pads half the height', () => {
    const old = fromOld([{ id: 'pads', w: 7, h: 200 }, { id: 'padset', w: 5, h: 260 }, { id: 'playlist', w: 12, h: 500 }])
    expect(ids(old)).toEqual([['pads', 'padset'], ['playlist']])
    const hs = rowHeights(old, 800)
    expect(hs[0]).toBeCloseTo(hs[1])
  })
})
