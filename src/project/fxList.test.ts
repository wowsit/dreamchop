import { describe, expect, it } from 'vitest'
import { FX, eqHz, fxInfo, newFx } from './fxList'
import type { FxType } from './types'

const ALL: FxType[] = [
  'eq', 'saturation', 'distortion', 'vintage', 'punch', 'room', 'bitcrush', 'compress', 'pump', 'reverb', 'delay',
  'chorus', 'phaser', 'flanger', 'vinyl', 'tape', 'lofi', 'stutter', 'tapestop', 'width',
]

describe('effect list', () => {
  it('describes every effect type exactly once', () => {
    expect(FX.map((f) => f.type).sort()).toEqual([...ALL].sort())
  })

  it('every knob has a sane range and a default inside it; choice lists contain the default', () => {
    for (const f of FX) {
      expect(f.params.length, f.type).toBeGreaterThan(0)
      expect(new Set(f.params.map((p) => p.key)).size, f.type).toBe(f.params.length)
      for (const p of f.params) {
        expect(p.min, `${f.type}.${p.key}`).toBeLessThan(p.max)
        expect(p.def, `${f.type}.${p.key}`).toBeGreaterThanOrEqual(p.min)
        expect(p.def, `${f.type}.${p.key}`).toBeLessThanOrEqual(p.max)
        if (p.steps) expect(p.steps.map((s) => s.v), `${f.type}.${p.key}`).toContain(p.def)
      }
    }
  })

  it('fxInfo finds an effect by type', () => {
    expect(fxInfo('reverb').name).toBe('Reverb')
    expect(fxInfo('delay').params.map((p) => p.key)).toEqual(['time', 'feedback', 'mix'])
  })

  it('newFx makes a switched-on effect with every knob at its default', () => {
    const r = newFx('reverb')
    expect(r).toEqual({ id: expect.any(String), type: 'reverb', on: true, p: { size: 0.4, mix: 0.35 } })
    expect(newFx('saturation').p).toEqual({ drive: 0.35, mix: 1 })
    expect(newFx('reverb').id).not.toBe(r.id)
    for (const t of ALL) expect(Object.keys(newFx(t).p).sort(), t).toEqual(fxInfo(t).params.map((p) => p.key).sort())
  })

  it('newFx copies are independent', () => {
    const a = newFx('eq')
    const b = newFx('eq')
    a.p.low = 6
    expect(b.p.low).toBe(0)
  })

  it('eqHz: 150 Hz at 0, 6 kHz at 1, clamped', () => {
    expect(eqHz(0)).toBe(150)
    expect(eqHz(1)).toBeCloseTo(6000)
    expect(eqHz(-1)).toBe(150)
    expect(eqHz(5)).toBeCloseTo(eqHz(1.3))
  })

  it('formats values for display', () => {
    const eq = fxInfo('eq').params
    expect(eq[0].fmt!(3)).toBe('+3.0 dB')
    expect(eq[0].fmt!(-1.5)).toBe('-1.5 dB')
    expect(eq[2].fmt!(0)).toBe('150 Hz')
    expect(fxInfo('reverb').params[0].fmt!(0.4)).toBe('40%')
    expect(fxInfo('bitcrush').params[1].fmt!(4)).toBe('÷4')
  })
})
