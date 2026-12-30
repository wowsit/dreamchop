import { describe, expect, it } from 'vitest'
import { arpeggiate, chordNotes, duplicate, humanize, inScale, legato, noteName, progressionHits, quantize, snapToScale, strum, transpose } from './piano'
import type { Hit } from './types'

const h = (beat: number, pitch: number, length = 1): Hit => ({ id: `${beat}-${pitch}`, pad: 0, beat, pitch, length })

describe('piano helpers', () => {
  it('names notes from the pad note (C4)', () => {
    expect(noteName(0)).toBe('C4')
    expect(noteName(-1)).toBe('B3')
    expect(noteName(13)).toBe('C#5')
  })
  it('knows scales and snaps into them', () => {
    expect(inScale(4, 0, 'major')).toBe(true)
    expect(inScale(3, 0, 'major')).toBe(false)
    expect(snapToScale(1, 0, 'major')).toBe(0)
    expect(snapToScale(6, 0, 'major')).toBe(5)
    expect(inScale(1, 0, 'off')).toBe(true)
  })
  it('builds fixed chords and chords of the scale', () => {
    expect(chordNotes(2, 'major', 0, 'off')).toEqual([2, 6, 9])
    // In C major: C → C E G, D → D F A (minor), B → B D F (diminished).
    expect(chordNotes(0, 'scale', 0, 'major')).toEqual([0, 4, 7])
    expect(chordNotes(2, 'scale', 0, 'major')).toEqual([2, 5, 9])
    expect(chordNotes(11, 'scale', 0, 'major')).toEqual([11, 14, 17])
    expect(chordNotes(-12, 'scale7', 0, 'major')).toEqual([-12, -8, -5, -1])
    // A minor root (9) in minor: A C E
    expect(chordNotes(9, 'scale', 9, 'minor')).toEqual([9, 12, 16])
  })
  it('makes a progression, one chord per bar', () => {
    const notes = progressionHits(3, [1, 5], 0, 'major', 0, 4)
    expect(notes.filter((n) => n.beat === 0).map((n) => n.pitch)).toEqual([-12, -8, -5])
    expect(notes.filter((n) => n.beat === 4).map((n) => n.pitch)).toEqual([-5, -1, 2])
    expect(notes.every((n) => n.pad === 3 && n.length === 4)).toBe(true)
  })
  it('arpeggiates a chord up, down and up-down', () => {
    const chord = [h(0, 7, 2), h(0, 0, 2), h(0, 4, 2)]
    expect(arpeggiate(chord, 0.5, 'up').map((x) => [x.beat, x.pitch])).toEqual([[0, 0], [0.5, 4], [1, 7], [1.5, 0]])
    expect(arpeggiate(chord, 1, 'down').map((x) => x.pitch)).toEqual([7, 4])
    expect(arpeggiate(chord, 0.25, 'updown').map((x) => x.pitch).slice(0, 5)).toEqual([0, 4, 7, 4, 0])
  })
  it('strums, quantizes, legatos, transposes and duplicates', () => {
    const s = strum([h(0, 4), h(0, 0)], 0.1)
    expect(s.find((x) => x.pitch === 0)!.beat).toBe(0)
    expect(s.find((x) => x.pitch === 4)!.beat).toBeCloseTo(0.1)
    expect(quantize([h(0.13, 0, 0.9)], 0.25)[0]).toMatchObject({ beat: 0.25, length: 0.75 })
    expect(legato([h(0, 0, 0.25), h(2, 0, 0.25)], 4).map((x) => x.length)).toEqual([2, 2])
    expect(transpose([h(0, 3)], -12)[0].pitch).toBe(-9)
    const d = duplicate([h(0, 0, 1), h(1, 2, 1)], 0.25)
    expect(d.map((x) => x.beat)).toEqual([2, 3])
  })
  it('humanizes within limits', () => {
    const r = humanize([h(1, 0)], 0.05, 2, () => 1)
    expect(r[0].beat).toBeCloseTo(1.05)
    expect(r[0].gain).toBeCloseTo(2)
  })
})

describe('piano tools added later', async () => {
  const p = await import('./piano')
  it('pentatonic and blues borrow the chords of their 7-note scale', () => {
    expect(p.chordNotes(0, 'scale', 0, 'blues')).toEqual([0, 3, 7])
    expect(p.progressionHits(0, [1], 0, 'pentaMinor', 0, 4).map((x) => x.pitch)).toEqual([-12, -9, -5])
  })
  it('groups humanized chords and strums them from the earliest note', () => {
    const hs = [h(0.02, 0), h(-0.01 + 0.01, 4), h(0.03, 7)]
    expect(p.chordsOf(hs)).toHaveLength(1)
    const s = p.strum(hs, 0.1).sort((a, b) => a.pitch! - b.pitch!)
    expect(s.map((x) => +x.beat.toFixed(2))).toEqual([0, 0.1, 0.2])
  })
  it('fits to scale, inverts, and clamps', () => {
    expect(p.fitToScale([h(0, 1), h(0, 6)], 0, 'major').map((x) => x.pitch)).toEqual([0, 5])
    expect(p.invert([h(0, 0), h(0, 4), h(0, 7)], true).map((x) => x.pitch).sort((a, b) => a! - b!)).toEqual([4, 7, 12])
    expect(p.invert([h(0, 0), h(0, 4), h(0, 7)], false).map((x) => x.pitch).sort((a, b) => a! - b!)).toEqual([-5, 0, 4])
    expect(p.clampPitch([h(0, 50)], -36, 36)[0].pitch).toBe(36)
  })
  it('puts chords into a rhythm for their length', () => {
    const r = p.rhythmize([h(0, 0, 2), h(0, 4, 2)], p.RHYTHMS.find((x) => x.name === 'Eighths')!)
    expect(r.filter((x) => x.pitch === 0).map((x) => x.beat)).toEqual([0, 0.5, 1, 1.5])
    expect(r.find((x) => x.beat === 0.5)!.gain).toBe(-3)
  })
  it('makes the same melody for the same idea number, in the scale, inside the range', () => {
    const a = p.melodyIdea(1, 0, 'major', 0, 8, 0.25, [], 7)
    const b = p.melodyIdea(1, 0, 'major', 0, 8, 0.25, [], 7)
    expect(a.map((x) => [x.beat, x.pitch])).toEqual(b.map((x) => [x.beat, x.pitch]))
    expect(a.length).toBeGreaterThan(2)
    expect(a.every((x) => p.inScale(x.pitch!, 0, 'major') && x.beat >= 0 && x.beat + x.length! <= 8 + 1e-9)).toBe(true)
  })
})

describe('real note names and the song key', async () => {
  const p = await import('./piano')
  it('names notes from the detected pad note', () => {
    expect(p.noteName(0, -3)).toBe('A3')
    expect(p.noteName(3, -3)).toBe('C4')
    expect(p.noteName(-12, 7)).toBe('G3')
  })
  it('reads keys, and puts the scale root on the key relative to the pad note', () => {
    expect(p.parseKey('A minor')).toEqual({ root: 9, minor: true })
    expect(p.parseKey('Bb major')).toEqual({ root: 10, minor: false })
    expect(p.parseKey('F#m')).toEqual({ root: 6, minor: true })
    expect(p.parseKey('nope')).toBeNull()
    expect(p.parseKey(null)).toBeNull()
    expect(p.keyRoot('A minor', 0)).toBe(9)
    expect(p.keyRoot('A minor', -3)).toBe(0) // the pad itself is an A
    expect(p.keyRoot('C major', 2)).toBe(10)
  })
})

describe('note chance and mute', async () => {
  const p = await import('./piano')
  it('rolls the same way for the same seed, and about as often as asked', () => {
    expect(p.rollChance(undefined, 1)).toBe(true)
    expect(p.rollChance(0, 1)).toBe(false)
    expect(p.rollChance(1)).toBe(true)
    const a = Array.from({ length: 50 }, (_, i) => p.rollChance(0.5, p.hashSeed('clip', i, 'note')))
    const b = Array.from({ length: 50 }, (_, i) => p.rollChance(0.5, p.hashSeed('clip', i, 'note')))
    expect(a).toEqual(b)
    let n = 0
    for (let i = 0; i < 2000; i++) if (p.playsInBlock({ id: 'x', chance: 0.25 }, 'c1', i)) n++
    expect(n / 2000).toBeGreaterThan(0.2)
    expect(n / 2000).toBeLessThan(0.3)
  })
  it('different blocks and repetitions roll on their own; muted notes never play', () => {
    const reps = (clip: string) => Array.from({ length: 32 }, (_, i) => p.playsInBlock({ id: 'n', chance: 0.5 }, clip, i))
    expect(reps('a')).not.toEqual(reps('b'))
    expect(new Set(reps('a')).size).toBe(2)
    expect(p.playsInBlock({ id: 'n', mute: true }, 'a', 0)).toBe(false)
  })
  it('toggles mute and sets chance', () => {
    expect(p.toggleMute([h(0, 0), { ...h(1, 0), mute: true }]).every((x) => x.mute)).toBe(true)
    expect(p.toggleMute([{ ...h(0, 0), mute: true }]).every((x) => !x.mute)).toBe(true)
    expect(p.setChance([h(0, 0)], 0.5)[0].chance).toBe(0.5)
    expect(p.setChance([{ ...h(0, 0), chance: 0.5 }], 1)[0].chance).toBeUndefined()
  })
})

describe('chop, glue and paste', async () => {
  const p = await import('./piano')
  it('chops notes into grid pieces', () => {
    const c = p.chop([h(1, 4, 1.1)], 0.25)
    expect(c.map((x) => +x.beat.toFixed(3))).toEqual([1, 1.25, 1.5, 1.75, 2])
    expect(c.map((x) => +x.length!.toFixed(3))).toEqual([0.25, 0.25, 0.25, 0.25, 0.1])
    expect(c[0].id).toBe('1-4')
    expect(new Set(c.map((x) => x.id)).size).toBe(5)
    expect(c.every((x) => x.pitch === 4)).toBe(true)
    expect(p.chop([h(0, 0, 0.25)], 0.25)).toHaveLength(1)
  })
  it('glues touching notes of the same pitch only', () => {
    const g = p.glue([h(0, 0, 1), h(1, 0, 0.5), h(1, 2, 1), h(2, 0, 1)])
    expect(g.filter((x) => x.pitch === 0).map((x) => [x.beat, x.length])).toEqual([[0, 1.5], [2, 1]])
    expect(g.filter((x) => x.pitch === 2)).toHaveLength(1)
    expect(g.find((x) => x.beat === 0)!.id).toBe('0-0')
  })
  it('chop then glue gives the note back', () => {
    const g = p.glue(p.chop([h(0, 7, 2)], 0.5))
    expect(g).toHaveLength(1)
    expect(g[0]).toMatchObject({ beat: 0, length: 2, pitch: 7 })
  })
  it('pastes copies starting at a beat', () => {
    const c = p.pasteAt([h(2, 0), h(3, 4)], 8)
    expect(c.map((x) => x.beat)).toEqual([8, 9])
    expect(c.every((x) => !['2-0', '3-4'].includes(x.id))).toBe(true)
  })
})
