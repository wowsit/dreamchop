import { beforeEach, describe, expect, it } from 'vitest'
import { add, defaultSpots, drumSpots, fromRows, insertAt, overlaps, resizeSide, useDeck, type Spot } from './deck'

const min = { w: 0.1, h: 0.1 }
const deck = () => useDeck.getState()
const at = (s: Spot[], id: string) => s.find((x) => x.id === id)!
/** Nothing overlaps and nothing leaves the screen. */
const valid = (s: Spot[]) => s.every((a, i) => a.x >= -1e-6 && a.y >= -1e-6 && a.x + a.w <= 1 + 1e-6 && a.y + a.h <= 1 + 1e-6 && !s.some((b, k) => k > i && overlaps(a, b)))
const area = (s: Spot[]) => s.reduce((a, r) => a + r.w * r.h, 0)
const nums = (s: Spot[]) => s.map((x) => [x.x, x.y, x.w, x.h].map((v) => +v.toFixed(9)))
beforeEach(() => deck().reset())

describe('dragging a side', () => {
  const s = defaultSpots()
  it('pads bigger downwards: only the playlist gives way, the windows beside stay as they are', () => {
    const next = resizeSide(s, 'pads', 'b', 0.65, min)
    expect(at(next, 'pads').h).toBeCloseTo(0.65)
    expect(at(next, 'playlist')).toMatchObject({ y: 0.65, w: 1 })
    expect(at(next, 'padset')).toBe(at(s, 'padset'))
    expect(at(next, 'library')).toBe(at(s, 'library'))
    expect(valid(next)).toBe(true)
  })
  it('playlist bigger upwards: the windows above give way, down to their smallest size', () => {
    const next = resizeSide(s, 'playlist', 't', 0.3, min)
    expect(at(next, 'playlist')).toMatchObject({ y: 0.3, h: 0.7 })
    for (const id of ['pads', 'padset', 'library']) expect(at(next, id).h).toBeCloseTo(0.3)
    expect(at(resizeSide(s, 'playlist', 't', 0, min), 'playlist').y).toBeCloseTo(0.1)
  })
  it('a side moved inwards takes along what sits against it, and only that', () => {
    expect(at(resizeSide(s, 'playlist', 't', 0.6, min), 'pads').h).toBeCloseTo(0.6)
    const small = resizeSide(s, 'pads', 'b', 0.4, min)
    expect(at(small, 'pads').h).toBeCloseTo(0.4)
    expect(at(small, 'playlist')).toBe(at(s, 'playlist'))
  })
  it('a side that did not move changes nothing', () => {
    const me = at(s, 'padset')
    for (const [side, edge] of [['l', me.x], ['r', me.x + me.w], ['t', me.y], ['b', me.y + me.h]] as const) expect(nums(resizeSide(s, 'padset', side, edge, min))).toEqual(nums(s))
  })
  it('a locked window keeps its place and stops the others', () => {
    const locked = s.map((x) => (x.id === 'padset' ? { ...x, pin: true } : x))
    expect(resizeSide(locked, 'playlist', 't', 0.3, min)).toBe(locked)
    expect(resizeSide(locked, 'padset', 'b', 0.8, min)).toBe(locked)
    expect(resizeSide(locked, 'pads', 'r', 0.6, min)).toBe(locked)
    expect(at(resizeSide(locked, 'pads', 'b', 0.7, min), 'padset')).toBe(at(locked, 'padset'))
  })
})

describe('moving windows', () => {
  it('beside another one, and the place it left is filled', () => {
    for (const side of ['l', 'r', 't', 'b'] as const)
      for (const [a, b] of [['pads', 'playlist'], ['pads', 'padset'], ['playlist', 'pads'], ['library', 'pads']]) {
        const next = insertAt(defaultSpots(), a, b, side)
        expect(valid(next)).toBe(true)
        expect(area(next)).toBeCloseTo(1)
      }
  })
  it('swap and move leave locked windows alone', () => {
    deck().swap('pads', 'playlist')
    expect(at(deck().spots, 'pads')).toMatchObject({ x: 0, y: 0.5, w: 1 })
    deck().pin('pads')
    const before = deck().spots
    deck().swap('pads', 'playlist')
    deck().move('library', 'pads', 'l')
    expect(deck().spots).toEqual(before)
  })
  it('floats and goes back to exactly its place', () => {
    const before = deck().spots
    deck().float('pads', { x: 5, y: 6, w: 400, h: 400 })
    expect(area(deck().spots)).toBeCloseTo(1)
    deck().dock('pads')
    expect(deck().spots).toEqual(before)
  })
  it('a new window goes into empty space first, else into half of the largest', () => {
    expect(at(add(resizeSide(defaultSpots(), 'pads', 'b', 0.2, min), 'mixer'), 'mixer')).toMatchObject({ x: 0, y: 0.2 })
    const next = add(defaultSpots(), 'mixer')
    expect(at(next, 'mixer')).toMatchObject({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 })
    expect(valid(next)).toBe(true)
  })
  it('an older saved layout keeps its look', () => {
    const next = fromRows([{ id: 'pads', w: 7, h: 200 }, { id: 'padset', w: 5, h: 300 }, { id: 'playlist', w: 12, h: 300 }])
    expect(at(next, 'padset')).toMatchObject({ y: 0, h: 0.5 })
    expect(at(next, 'padset').x).toBeCloseTo(7 / 12)
    expect(at(next, 'playlist')).toMatchObject({ x: 0, y: 0.5, w: 1, h: 0.5 })
  })

  it('a closed window is gone, the others fill its place, and opening it again puts it back', () => {
    for (const { id } of defaultSpots()) {
      deck().reset()
      const before = deck().spots
      deck().close(id)
      expect(deck().spots).toHaveLength(3)
      expect(area(deck().spots)).toBeCloseTo(1)
      expect(valid(deck().spots)).toBe(true)
      deck().open(id)
      expect(deck().spots).toEqual(before)
    }
    for (const { id } of defaultSpots()) deck().close(id)
    expect(deck().spots).toEqual([])
    deck().open('mixer')
    expect(deck().spots).toEqual([{ id: 'mixer', x: 0, y: 0, w: 1, h: 1 }])
  })
  it('a place no side covers exactly is still filled', () => {
    // four windows turning around the one in the middle
    const s: Spot[] = [
      { id: 'pads', x: 0, y: 0, w: 0.6, h: 0.3 },
      { id: 'padset', x: 0.6, y: 0, w: 0.4, h: 0.6 },
      { id: 'library', x: 0.3, y: 0.6, w: 0.7, h: 0.4 },
      { id: 'mixer', x: 0, y: 0.3, w: 0.3, h: 0.7 },
      { id: 'song', x: 0.3, y: 0.3, w: 0.3, h: 0.3 },
    ]
    deck().setSpots(s)
    deck().close('song')
    expect(valid(deck().spots)).toBe(true)
    expect(deck().spots).toHaveLength(4)
  })
})

describe('a layout for songs and one for drum kits', () => {
  it('the drum layout has the beat editor open and fills the screen', () => {
    expect(at(drumSpots(), 'beat')).toBeTruthy()
    expect(valid(drumSpots())).toBe(true)
    expect(area(drumSpots())).toBeCloseTo(1)
  })
  it('each keeps its own changes, also after a reload', () => {
    deck().show('song')
    deck().reset()
    deck().close('library')
    const song = deck().spots
    deck().show('drums')
    deck().reset()
    expect(deck().spots).toEqual(drumSpots())
    deck().close('playlist')
    const drums = deck().spots
    deck().show('song')
    expect(deck().spots).toEqual(song)
    const saved = JSON.parse(localStorage.getItem('dreamchop.deck4')!)
    expect(saved.spots).toEqual(song)
    expect(saved.drums.spots).toEqual(drums)
    deck().show('drums')
    expect(deck().spots).toEqual(drums)
    // Which one is on screen doesn't change which is which.
    expect(JSON.parse(localStorage.getItem('dreamchop.deck4')!)).toMatchObject({ spots: song, drums: { spots: drums } })
    deck().show('song')
    deck().reset()
  })
})
