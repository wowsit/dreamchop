import type { FxSlot, FxType } from './types'
import { uid } from './sound'

/** A knob of an effect. Values are stored as-is; `steps` makes it a choice list instead of a knob. */
export type FxParam = { key: string; label: string; min: number; max: number; def: number; hint: string; steps?: { v: number; l: string }[]; fmt?: (v: number) => string }
export type FxInfo = { type: FxType; name: string; group: string; hint: string; params: FxParam[] }

const pct = (v: number) => `${Math.round(v * 100)}%`
const mix: FxParam = { key: 'mix', label: 'Mix', min: 0, max: 1, def: 0.35, hint: 'How much of the effect you hear', fmt: pct }
const NOTE = [
  { v: 0.25, l: '1/16' },
  { v: 0.5, l: '1/8' },
  { v: 0.75, l: '1/8.' },
  { v: 1, l: '1/4' },
  { v: 2, l: '1/2' },
]

/** The EQ's middle frequency from its 0…1 knob: 150 Hz … 6 kHz. */
export const eqHz = (v: number) => 150 * Math.pow(40, Math.max(0, Math.min(1.3, v)))

export const FX: FxInfo[] = [
  {
    type: 'eq',
    name: 'EQ',
    group: 'Color',
    hint: 'More or less bass, middle and treble',
    params: [
      { key: 'low', label: 'Bass', min: -12, max: 12, def: 0, hint: 'Below about 120 Hz', fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB` },
      { key: 'mid', label: 'Middle', min: -12, max: 12, def: 0, hint: 'Around the frequency below', fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB` },
      { key: 'freq', label: 'Where', min: 0, max: 1, def: 0.5, hint: 'Which middle: low and boxy … high and cracking', fmt: (v) => `${Math.round(eqHz(v))} Hz` },
      { key: 'high', label: 'Treble', min: -12, max: 12, def: 0, hint: 'Above about 6 kHz', fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB` },
    ],
  },
  { type: 'saturation', name: 'Saturation', group: 'Color', hint: 'Warm, gritty overdrive: from tape warmth to full distortion', params: [{ key: 'drive', label: 'Drive', min: 0, max: 1, def: 0.35, hint: 'How hard it is pushed', fmt: pct }, { ...mix, def: 1 }] },
  {
    type: 'distortion',
    name: 'Distortion',
    group: 'Color',
    hint: 'Loud, dirty distortion: crunchy guitar amp, hard clipping, fuzz or warm tube',
    params: [
      { key: 'drive', label: 'Drive', min: 0, max: 1, def: 0.5, hint: 'How dirty it gets', fmt: pct },
      { key: 'style', label: 'Style', min: 0, max: 3, def: 0, hint: 'The kind of distortion', steps: [{ v: 0, l: 'Crunch' }, { v: 1, l: 'Hard' }, { v: 2, l: 'Fuzz' }, { v: 3, l: 'Tube' }] },
      { key: 'tone', label: 'Tone', min: 0, max: 1, def: 0.6, hint: 'Dark … bright', fmt: pct },
      { ...mix, def: 1 },
    ],
  },
  {
    type: 'vintage',
    name: 'Vintage sampler',
    group: 'Color',
    hint: 'The gritty, dusty sound of old 12-bit drum samplers (the classic 90s hip-hop sound)',
    params: [
      { key: 'age', label: 'Grit', min: 0, max: 1, def: 0.45, hint: 'Clean 12-bit … crunchy, like pitching the sample up and down', fmt: pct },
      { key: 'filter', label: 'Filter', min: 0, max: 1, def: 0.55, hint: 'Dark and dusty … open', fmt: pct },
      { ...mix, def: 1 },
    ],
  },
  { type: 'bitcrush', name: 'Bitcrush', group: 'Color', hint: 'Old sampler / video game crunch', params: [{ key: 'bits', label: 'Bits', min: 3, max: 16, def: 8, hint: 'Fewer bits = more crunch', fmt: (v) => `${Math.round(v)}` }, { key: 'down', label: 'Rate', min: 1, max: 24, def: 4, hint: 'Lower sample rate = darker and dirtier', fmt: (v) => `÷${Math.round(v)}` }, { ...mix, def: 1 }] },
  { type: 'tape', name: 'Tape', group: 'Color', hint: 'Old cassette: wobbly pitch and soft highs', params: [{ key: 'wobble', label: 'Wobble', min: 0, max: 1, def: 0.4, hint: 'Pitch going slightly up and down', fmt: pct }, { key: 'warmth', label: 'Warmth', min: 0, max: 1, def: 0.4, hint: 'Softer highs and a bit of grit', fmt: pct }] },
  { type: 'lofi', name: 'Lo-fi radio', group: 'Color', hint: 'Thin, boxed-in sound like an old radio or phone', params: [{ key: 'amount', label: 'Amount', min: 0, max: 1, def: 0.6, hint: 'From a little thin to a tiny speaker', fmt: pct }] },
  { type: 'vinyl', name: 'Vinyl', group: 'Color', hint: 'Record crackle and hiss under the sound', params: [{ key: 'amount', label: 'Noise', min: 0, max: 1, def: 0.4, hint: 'How loud the hiss and crackle are', fmt: pct }, { key: 'crackle', label: 'Crackle', min: 0, max: 1, def: 0.5, hint: 'How many pops', fmt: pct }] },
  { type: 'compress', name: 'Compression', group: 'Punch', hint: 'Evens out loud and quiet parts so it hits harder', params: [{ key: 'amount', label: 'Amount', min: 0, max: 1, def: 0.5, hint: 'More = flatter and louder', fmt: pct }] },
  { type: 'pump', name: 'Sidechain pump', group: 'Punch', hint: 'Ducks the volume on every beat, like a kick pushing it down', params: [{ key: 'depth', label: 'Depth', min: 0, max: 1, def: 0.6, hint: 'How far it ducks', fmt: pct }, { key: 'rate', label: 'Every', min: 0.25, max: 2, def: 1, hint: 'How often it pumps', steps: NOTE.filter((n) => n.v !== 0.75) }] },
  {
    type: 'punch',
    name: 'Punch',
    group: 'Punch',
    hint: 'Makes the hit of each drum snap harder (and the ring after it longer or shorter)',
    params: [
      { key: 'attack', label: 'Hit', min: 0, max: 1, def: 0.6, hint: 'How hard the start of each hit snaps', fmt: pct },
      { key: 'sustain', label: 'Body', min: 0, max: 1, def: 0.5, hint: 'Shorter … as is (middle) … longer ring', fmt: pct },
      { ...mix, def: 1 },
    ],
  },
  { type: 'stutter', name: 'Stutter', group: 'Punch', hint: 'Chops the sound on and off in time (trap-style gate)', params: [{ key: 'rate', label: 'Every', min: 0.25, max: 1, def: 0.25, hint: 'Size of the chops', steps: NOTE.filter((n) => n.v <= 1 && n.v !== 0.75) }, { key: 'gap', label: 'Gap', min: 0, max: 0.9, def: 0.5, hint: 'How much silence in each chop', fmt: pct }] },
  { type: 'tapestop', name: 'Tape stop', group: 'Punch', hint: 'Slows down to a stop at the end, like pulling the plug', params: [{ key: 'beats', label: 'Length', min: 0.25, max: 4, def: 1, hint: 'How long the slowdown takes', steps: [{ v: 0.5, l: '½ beat' }, { v: 1, l: '1 beat' }, { v: 2, l: '2 beats' }, { v: 4, l: '1 bar' }] }] },
  {
    type: 'room',
    name: 'Room & air',
    group: 'Space',
    hint: 'A short room around the sound and an airy shine on top: drums that breathe instead of sounding dry',
    params: [
      { key: 'size', label: 'Room', min: 0, max: 1, def: 0.4, hint: 'Small booth … big room', fmt: pct },
      { key: 'air', label: 'Air', min: 0, max: 1, def: 0.4, hint: 'Shine and breath on the top end', fmt: pct },
      { ...mix, def: 0.35 },
    ],
  },
  { type: 'reverb', name: 'Reverb', group: 'Space', hint: 'Room around the sound, from small room to huge hall', params: [{ key: 'size', label: 'Size', min: 0, max: 1, def: 0.4, hint: 'Bigger = longer tail', fmt: pct }, mix] },
  { type: 'delay', name: 'Echo', group: 'Space', hint: 'Repeats in time with the beat', params: [{ key: 'time', label: 'Time', min: 0.25, max: 2, def: 0.75, hint: 'Gap between repeats', steps: NOTE }, { key: 'feedback', label: 'Repeats', min: 0, max: 0.9, def: 0.4, hint: 'How many repeats', fmt: pct }, { ...mix, def: 0.3 }] },
  { type: 'width', name: 'Stereo width', group: 'Space', hint: 'Narrower (mono) or wider than the original', params: [{ key: 'width', label: 'Width', min: 0, max: 2, def: 1.5, hint: '0 = mono, 1 = as is, 2 = very wide', fmt: (v) => `${Math.round(v * 100)}%` }] },
  { type: 'chorus', name: 'Chorus', group: 'Motion', hint: 'Thicker, shimmering sound, like several voices at once', params: [{ key: 'rate', label: 'Speed', min: 0, max: 1, def: 0.3, hint: 'How fast it moves', fmt: pct }, { key: 'depth', label: 'Depth', min: 0, max: 1, def: 0.6, hint: 'How strong the movement is', fmt: pct }, { ...mix, def: 0.5 }] },
  { type: 'phaser', name: 'Phaser', group: 'Motion', hint: 'A sweeping, swooshing movement', params: [{ key: 'rate', label: 'Speed', min: 0, max: 1, def: 0.25, hint: 'How fast it sweeps', fmt: pct }, { key: 'depth', label: 'Depth', min: 0, max: 1, def: 0.6, hint: 'How wide the sweep is', fmt: pct }, { ...mix, def: 0.5 }] },
  { type: 'flanger', name: 'Flanger', group: 'Motion', hint: 'Jet-plane whoosh', params: [{ key: 'rate', label: 'Speed', min: 0, max: 1, def: 0.2, hint: 'How fast it sweeps', fmt: pct }, { key: 'depth', label: 'Depth', min: 0, max: 1, def: 0.7, hint: 'How strong the whoosh is', fmt: pct }, { ...mix, def: 0.5 }] },
]

export const fxInfo = (t: FxType) => FX.find((f) => f.type === t)!

export function newFx(type: FxType): FxSlot {
  const info = fxInfo(type)
  return { id: uid(), type, on: true, p: Object.fromEntries(info.params.map((x) => [x.key, x.def])) }
}
