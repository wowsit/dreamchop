import { expect, it } from 'vitest'
import { recall, remember } from './remember'

it('remembers values, and falls back when nothing readable is there', () => {
  expect(recall('dreamchop.x', 22)).toBe(22)
  remember('dreamchop.x', { a: [1] })
  expect(recall('dreamchop.x', null)).toEqual({ a: [1] })
  localStorage.setItem('dreamchop.x', 'not json')
  expect(recall('dreamchop.x', 5)).toBe(5)
})
