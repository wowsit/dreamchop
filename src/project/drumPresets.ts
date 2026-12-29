import type { DrumKind, FxType } from './types'

/** An effect on a pad: its kind and the knobs that differ from the defaults. */
export type FxSpec = [FxType, Record<string, number>?]

/** The parts of a drum kit. A kit made here has them on pads 1–9 in this order. */
export type Role = 'kick' | 'snare' | 'clap' | 'hat' | 'openhat' | '808' | 'tom' | 'perc' | 'rim' | 'crash'

export const ROLES: { role: Role; kind: DrumKind; label: string; p?: Record<string, number>; gain: number }[] = [
  { role: 'kick', kind: 'kick', label: 'Kick', gain: 0 },
  { role: 'snare', kind: 'snare', label: 'Snare', gain: -2 },
  { role: 'clap', kind: 'clap', label: 'Clap', gain: -3 },
  { role: 'hat', kind: 'hat', label: 'Hi-hat', p: { open: 0 }, gain: -9 },
  { role: 'openhat', kind: 'hat', label: 'Open hat', p: { open: 0.7 }, gain: -11 },
  { role: '808', kind: '808', label: '808', gain: -2 },
  { role: 'tom', kind: 'tom', label: 'Tom', gain: -5 },
  { role: 'perc', kind: 'perc', label: 'Perc', gain: -7 },
  { role: 'rim', kind: 'rim', label: 'Rim', gain: -7 },
]

export type DrumPreset = {
  name: string
  /** Where it shows in the style list. */
  group?: string
  /** Effects on each part's pad ('all' = on every pad, first). */
  fx?: Partial<Record<Role | 'all', FxSpec[]>>
  /** Tempo it is made for (shown, not forced). */
  bpm: number
  /** Knob changes per part, on top of the defaults. */
  kit: Partial<Record<Role, Record<string, number>>>
  gains?: Partial<Record<Role, number>>
  /** One character per step: . off, o soft, x normal, X loud, 2/3/4 a roll. */
  steps: Partial<Record<Role, string>>
  /** Notes of the 808's steps, in turn (semitones from its key note). */
  notes?: number[]
  res?: number
  bars?: number
  swing?: number
  human?: number
}

export const DRUM_PRESETS: Record<string, DrumPreset> = {
  // ---------- Hip-hop: the sound of particular eras and producers ----------
  stronger: {
    name: 'Kanye · Stronger',
    group: 'Hip-hop',
    bpm: 104,
    human: 0.04,
    bars: 2,
    // Kick and snare tuned by measuring the real song's drums (bands, tail, crest, air).
    kit: {
      kick: { punch: 0.81, length: 0.37, pitch: 0, drive: 0.28, click: 0.4, sub: 0.35, drop: 1, tone: 1 },
      snare: { body: 0.84, snap: 0.27, length: 1, tone: 0, color: 0.62, clap: 0.49 },
      clap: { spread: 0.91, length: 0.37, tone: 1, room: 0.68 },
      hat: { bright: 0.45, tone: 0.5 },
      '808': { length: 0.6, drive: 0.4, slide: 0.05 },
    },
    gains: { kick: 0, snare: 0, clap: -4.8, hat: -12 },
    fx: {
      kick: [['punch', { attack: 0.72, sustain: 0.3 }], ['distortion', { drive: 0.31, style: 3, tone: 0.81, mix: 0.91 }], ['compress', { amount: 0.37 }]],
      snare: [
        ['punch', { attack: 0.88 }],
        ['distortion', { drive: 0.62, style: 1, tone: 0.85, mix: 1 }],
        ['vintage', { age: 0.12, filter: 0.52, mix: 0.86 }],
        ['eq', { low: 4.3, mid: -8.3, freq: 0.28, high: -1.9 }],
        ['room', { size: 0.8, air: 0.59, mix: 0.16 }],
        ['reverb', { size: 0.87, mix: 0.45 }],
      ],
      clap: [['eq', { low: 4.3, mid: -8.3, freq: 0.28, high: -1.9 }], ['room', { size: 0.8, air: 0.59, mix: 0.16 }], ['reverb', { size: 0.87, mix: 0.45 }]],
      hat: [['vintage', { age: 0.2, filter: 0.6, mix: 0.6 }]],
    },
    steps: {
      kick: 'o.X.....X......x  o.X.....X.....xx',
      snare: '....X.......X...  ....X.......X...',
      clap: '....X.......X...  ....X.......X...',
      hat: '..x...x...x...x.  ..x...x...x...x.',
    },
  },
  hardest: {
    name: 'Hardest (beyond Kanye)',
    group: 'Hip-hop',
    bpm: 88,
    swing: 0.2,
    human: 0.12,
    bars: 2,
    kit: {
      kick: { punch: 0.9, length: 0.4, pitch: 0.05, drive: 0.4, click: 0.5, sub: 0.45, drop: 1, tone: 1 },
      snare: { body: 0.84, snap: 0.4, length: 1, tone: 0, color: 0.62, clap: 0.6 },
      clap: { spread: 0.91, length: 0.4, tone: 1, room: 0.7 },
      hat: { bright: 0.55, tone: 0.5 },
      openhat: { open: 0.55, bright: 0.5 },
      '808': { length: 0.7, drive: 0.6, slide: 0.1 },
    },
    gains: { kick: 3, snare: 1.5, clap: -4, hat: -8 },
    fx: {
      kick: [['punch', { attack: 0.85, sustain: 0.35 }], ['distortion', { drive: 0.42, style: 3, tone: 0.75, mix: 0.95 }], ['compress', { amount: 0.45 }]],
      snare: [['punch', { attack: 0.95 }], ['distortion', { drive: 0.7, style: 1, tone: 0.85, mix: 1 }], ['vintage', { age: 0.15, filter: 0.55, mix: 0.85 }], ['eq', { low: 4, mid: -8, freq: 0.28, high: -1 }], ['room', { size: 0.8, air: 0.6, mix: 0.2 }], ['reverb', { size: 0.85, mix: 0.42 }]],
      clap: [['eq', { low: 4, mid: -8, freq: 0.28, high: -1 }], ['room', { size: 0.8, air: 0.6, mix: 0.2 }], ['reverb', { size: 0.85, mix: 0.42 }]],
      hat: [['vintage', { age: 0.25, filter: 0.7, mix: 0.6 }]],
      '808': [['distortion', { drive: 0.4, style: 0, tone: 0.45, mix: 0.6 }]],
    },
    steps: {
      kick: 'X.....x.X.x.....  X.....x.X.....xx',
      snare: '....X.......X...  ....X.......X..o',
      clap: '....x.......x...  ....x.......x...',
      hat: 'x.x.x.x.x.x.x.x.  x.x.x.x.x.x.x.x.',
      openhat: '................  ..............x.',
      '808': 'X.....x.X.......  X.....x.X.......',
    },
    notes: [0, 0, -2, 0, 0, 3],
  },
  heartbreak: {
    name: 'Kanye · 808s & heartbreak',
    group: '808',
    bpm: 84,
    human: 0.03,
    bars: 2,
    kit: {
      kick: { punch: 0.6, length: 0.6, pitch: 0.22, drive: 0.15, click: 0.3, sub: 0.9, drop: 0.35 },
      clap: { spread: 0.55, length: 0.45, tone: 0.45, room: 0.7 },
      tom: { pitch: 0.3, length: 0.7, punch: 0.5 },
      hat: { bright: 0.45, tone: 0.45 },
      perc: { metal: 0.75 },
      '808': { length: 1, slide: 0.05, glide: 0.4, drive: 0.15, click: 0.15 },
    },
    gains: { clap: -1, hat: -11, perc: -10 },
    fx: {
      kick: [['compress', { amount: 0.5 }]],
      clap: [['room', { size: 0.8, air: 0.5, mix: 0.4 }], ['reverb', { size: 0.75, mix: 0.35 }]],
      tom: [['reverb', { size: 0.7, mix: 0.3 }]],
      '808': [['saturation', { drive: 0.3, mix: 0.6 }]],
    },
    steps: {
      kick: 'X.........X.....  X.........X.....',
      clap: '....X.......X...  ....X.......X...',
      hat: 'x...x...x...x...  x...x...x...x...',
      tom: '................  ............x.xx',
      perc: '......x.........  ......x.......x.',
      '808': 'X.........X.....  X.........X.....',
    },
    notes: [0, -2, -4, -5],
  },
  bounce808: {
    name: '808 bounce',
    group: '808',
    bpm: 145,
    human: 0.04,
    bars: 2,
    kit: {
      kick: { punch: 0.9, length: 0.2, pitch: 0.42, click: 0.6 },
      clap: { spread: 0.4, length: 0.3, tone: 0.55, room: 0.35 },
      hat: { bright: 0.75, tone: 0.6 },
      openhat: { open: 0.4, bright: 0.6 },
      '808': { length: 0.8, slide: 0.2, glide: 0.3, drive: 0.5, click: 0.3 },
    },
    gains: { hat: -10, kick: -2 },
    fx: { '808': [['distortion', { drive: 0.3, style: 3, tone: 0.5, mix: 0.5 }]] },
    steps: {
      kick: 'X.....X...X.....  X..X......X.....',
      clap: '........X.......  ........X.......',
      hat: 'x.x.x.x.x3x.x.x.  x.x.x.x.x.x.4.x.',
      openhat: '..............x.  ................',
      '808': 'X.....X...X...X.  X..X......X..X..',
    },
    notes: [0, 0, 12, 0, 0, 3, -2, -5],
  },
  memphis: {
    name: 'Memphis cowbell',
    group: '808',
    bpm: 130,
    swing: 0.1,
    human: 0.05,
    bars: 2,
    kit: {
      kick: { punch: 0.8, length: 0.3, pitch: 0.35, drive: 0.4 },
      clap: { spread: 0.35, length: 0.25, tone: 0.6, room: 0.2 },
      hat: { bright: 0.6 },
      perc: { metal: 0.9 },
      '808': { length: 0.9, slide: 0.1, drive: 0.6 },
    },
    gains: { perc: -6, hat: -9 },
    fx: { all: [['vintage', { age: 0.5, filter: 0.5, mix: 0.8 }]] },
    steps: {
      kick: 'X..X..X...X.....  X..X..X...X..X..',
      clap: '....X.......X...  ....X.......X...',
      hat: 'x.x.x.x.x.x.x.x.  x.x.x.x.x.x.xxxx',
      perc: 'x..x..x...x.x...  x..x..x...x.x.x.',
      '808': 'X..X..X...X.....  X..X..X...X..X..',
    },
    notes: [0, 0, 3, 0, 5, 3, 0, -2],
  },
  kanyesoul: {
    name: 'Kanye · soul era',
    group: 'Hip-hop',
    bpm: 90,
    swing: 0.25,
    human: 0.15,
    bars: 2,
    kit: {
      kick: { punch: 0.9, length: 0.3, pitch: 0.3, drive: 0.45, click: 0.6, sub: 0.4 },
      snare: { body: 0.8, snap: 0.8, length: 0.4, tone: 0.35, color: 0.45, clap: 0.55 },
      hat: { bright: 0.5 },
      openhat: { open: 0.55, bright: 0.45 },
    },
    gains: { kick: 0, snare: 0 },
    fx: {
      kick: [['punch', { attack: 0.7, sustain: 0.55 }], ['compress', { amount: 0.6 }]],
      snare: [['punch', { attack: 0.6 }], ['distortion', { drive: 0.25, style: 0, tone: 0.6, mix: 0.45 }], ['room', { size: 0.3, air: 0.4, mix: 0.25 }]],
      hat: [['vintage', { age: 0.2, filter: 0.7, mix: 0.6 }]],
    },
    steps: {
      kick: 'X.....x.X.x.....  X.....x.X.....x.',
      snare: '....X.......X...  ....X.......X...',
      hat: 'x.x.x.x.x.x.x.x.  x.x.x.x.x.x.x.x.',
      openhat: '................  ..............x.',
    },
  },
  asap: {
    name: 'A$AP · cloud',
    group: 'Hip-hop',
    bpm: 72,
    swing: 0.1,
    human: 0.1,
    bars: 2,
    kit: {
      kick: { punch: 0.4, length: 0.5, pitch: 0.25, drive: 0.1, click: 0.1, sub: 0.6 },
      clap: { spread: 0.55, length: 0.6, tone: 0.4, room: 0.7 },
      snare: { body: 0.5, snap: 0.5, length: 0.5 },
      hat: { bright: 0.35, tone: 0.55 },
      openhat: { open: 0.8, bright: 0.3 },
      '808': { length: 0.9, slide: 0.05 },
    },
    gains: { hat: -10, openhat: -12, clap: -2 },
    fx: {
      kick: [['compress', { amount: 0.3 }]],
      clap: [['room', { size: 0.7, air: 0.6, mix: 0.4 }], ['reverb', { size: 0.85, mix: 0.5 }]],
      snare: [['reverb', { size: 0.7, mix: 0.4 }]],
      hat: [['room', { size: 0.5, air: 0.8, mix: 0.5 }], ['chorus', { rate: 0.2, depth: 0.5, mix: 0.4 }], ['reverb', { size: 0.6, mix: 0.3 }]],
      openhat: [['reverb', { size: 0.8, mix: 0.45 }]],
    },
    steps: {
      kick: 'X.........X.....  X......X..X.....',
      clap: '........X.......  ........X.......',
      hat: 'x.x.x.x.x.x.x3x.  x.x.x.x.x.x.4.x.',
      openhat: '......x.........  ..............x.',
      '808': 'X.........X.....  X......X........',
    },
    notes: [0, 0, -4, -2],
  },
  tyler: {
    name: 'Tyler · fuzz',
    group: 'Hip-hop',
    bpm: 92,
    swing: 0.35,
    human: 0.4,
    bars: 2,
    kit: {
      kick: { punch: 0.8, length: 0.35, pitch: 0.35, drive: 0.7, click: 0.5 },
      snare: { body: 0.7, snap: 0.9, length: 0.35, tone: 0.45, color: 0.6, clap: 0.3 },
      hat: { bright: 0.6 },
      tom: { pitch: 0.35, length: 0.5 },
      perc: { metal: 0.6 },
    },
    fx: {
      all: [['vintage', { age: 0.35, filter: 0.55, mix: 0.7 }]],
      kick: [['distortion', { drive: 0.55, style: 2, tone: 0.45, mix: 0.8 }], ['punch', { attack: 0.6 }]],
      snare: [['distortion', { drive: 0.4, style: 2, tone: 0.55, mix: 0.6 }], ['room', { size: 0.4, mix: 0.3 }]],
      hat: [['distortion', { drive: 0.3, style: 0, mix: 0.4 }]],
    },
    steps: {
      kick: 'X..x....X.X.....  X..x......X..x..',
      snare: '....X.......X...  ....X..o....X...',
      hat: 'x.x.xxx.x.x.xxx.  x.x.xxx.x.x.x.xx',
      tom: '................  ............x.x.',
    },
  },
  joey: {
    name: 'Joey · 90s New York',
    group: 'Hip-hop',
    bpm: 90,
    swing: 0.55,
    human: 0.3,
    bars: 2,
    kit: {
      kick: { punch: 0.7, length: 0.3, pitch: 0.3, drive: 0.35, click: 0.4 },
      snare: { body: 0.75, snap: 0.65, length: 0.35, tone: 0.3, color: 0.35, clap: 0.2 },
      hat: { bright: 0.3, tone: 0.4 },
      openhat: { open: 0.5, bright: 0.3 },
    },
    fx: {
      all: [['vintage', { age: 0.55, filter: 0.45, mix: 1 }], ['compress', { amount: 0.45 }]],
      snare: [['room', { size: 0.35, air: 0.2, mix: 0.25 }]],
    },
    steps: {
      kick: 'X......X..X.....  X.....X...X..x..',
      snare: '....X.......X...  ....X.......X..o',
      hat: 'x.x.x.x.x.x.x.x.  x.x.x.x.x.x.x.x.',
      openhat: '..............x.  ..............x.',
      rim: '..........o.....  ................',
    },
  },
  premier: {
    name: 'Golden era · chopped',
    group: 'Hip-hop',
    bpm: 94,
    swing: 0.2,
    human: 0.15,
    kit: {
      kick: { punch: 0.75, length: 0.32, pitch: 0.32, drive: 0.4, click: 0.5 },
      snare: { body: 0.7, snap: 0.8, length: 0.32, tone: 0.4, color: 0.5 },
      hat: { bright: 0.4 },
    },
    fx: {
      all: [['vintage', { age: 0.7, filter: 0.4, mix: 1 }], ['compress', { amount: 0.55 }]],
      kick: [['punch', { attack: 0.5 }]],
      snare: [['distortion', { drive: 0.2, style: 0, mix: 0.4 }]],
    },
    steps: {
      kick: 'X......xX.......',
      snare: '....X.......X...',
      hat: 'x.x.x.x.x.x.x.x.',
    },
  },
  dilla: {
    name: 'Dilla · drunk swing',
    group: 'Hip-hop',
    bpm: 88,
    swing: 0.8,
    human: 0.7,
    bars: 2,
    kit: {
      kick: { punch: 0.55, length: 0.35, pitch: 0.28, drive: 0.25, click: 0.25 },
      snare: { body: 0.6, snap: 0.55, length: 0.35, tone: 0.3, color: 0.3 },
      hat: { bright: 0.3, tone: 0.45 },
    },
    fx: {
      all: [['vintage', { age: 0.5, filter: 0.5, mix: 1 }]],
      kick: [['compress', { amount: 0.5 }]],
      snare: [['room', { size: 0.3, mix: 0.2 }]],
    },
    steps: {
      kick: 'X.....x...x.....  X.......x.x.....',
      snare: '....X.......X...  ....X.......X...',
      hat: 'x.xxx.x.x.xxx.x.  x.x.x.xxx.x.x.x.',
    },
  },
  peterock: {
    name: 'Soul brother · open hats',
    group: 'Hip-hop',
    bpm: 93,
    swing: 0.5,
    human: 0.25,
    bars: 2,
    kit: {
      kick: { punch: 0.7, length: 0.32, pitch: 0.3, drive: 0.3 },
      snare: { body: 0.7, snap: 0.7, length: 0.38, tone: 0.35 },
      hat: { bright: 0.45 },
      openhat: { open: 0.6, bright: 0.5 },
    },
    gains: { openhat: -9 },
    fx: {
      all: [['vintage', { age: 0.4, filter: 0.65, mix: 1 }]],
      openhat: [['room', { size: 0.4, air: 0.6, mix: 0.3 }]],
    },
    steps: {
      kick: 'X.........X.....  X......X..X.....',
      snare: '....X.......X...  ....X.......X...',
      hat: 'x...x...x...x...  x...x...x...x.x.',
      openhat: '..x...x...x...x.  ..x...x...x...x.',
    },
  },

  boombap: {
    name: 'Boom bap',
    bpm: 90,
    swing: 0.45,
    human: 0.25,
    bars: 2,
    kit: {
      kick: { punch: 0.7, length: 0.3, pitch: 0.3, drive: 0.35, click: 0.4 },
      snare: { body: 0.7, snap: 0.6, length: 0.35, tone: 0.3, color: 0.35 },
      hat: { bright: 0.35, tone: 0.4 },
      openhat: { open: 0.55, bright: 0.35 },
    },
    steps: {
      kick: 'X......x.X......  X.........x.....',
      snare: '....X.......X...  ....X.......X..o',
      hat: 'x.x.x.x.x.x.x.x.  x.x.x.x.x.x.x.o.',
      openhat: '................  ..............x.',
    },
  },
  trap: {
    name: 'Trap',
    bpm: 140,
    human: 0.05,
    bars: 2,
    kit: {
      kick: { punch: 0.8, length: 0.25, pitch: 0.4, click: 0.5 },
      clap: { spread: 0.45, length: 0.3, tone: 0.5, room: 0.4 },
      hat: { bright: 0.75, tone: 0.6 },
      '808': { length: 0.75, slide: 0.2, drive: 0.35 },
    },
    gains: { hat: -10 },
    steps: {
      kick: 'X......X..X.....  X.........X..X..',
      clap: '........X.......  ........X.......',
      hat: 'x.x.x.x3x.x.x.4.  x.x.x.x.x.x2x.4.',
      '808': 'X......X..X.....  X.........X.....',
      openhat: '..............x.  ................',
    },
    notes: [0, 0, 3, 0, -2],
  },
  lofi: {
    name: 'Lo-fi',
    bpm: 80,
    swing: 0.6,
    human: 0.4,
    bars: 2,
    kit: {
      kick: { punch: 0.4, length: 0.3, pitch: 0.25, drive: 0.1, click: 0.1 },
      snare: { body: 0.6, snap: 0.4, length: 0.3, tone: 0.25, color: 0.2 },
      hat: { bright: 0.2, tone: 0.3 },
      rim: { pitch: 0.4, length: 0.35 },
    },
    gains: { hat: -11, snare: -4 },
    steps: {
      kick: 'X.....x...X.....  X.....x.....x...',
      snare: '....X.......X...  ....X.......X..o',
      hat: 'x.xox.x.x.xox.x.  x.xox.x.x.xox.xo',
      rim: '..........o.....  ..o.............',
    },
  },
  drill: {
    name: 'Drill',
    bpm: 142,
    human: 0.05,
    res: 3,
    bars: 2,
    kit: {
      kick: { punch: 0.7, length: 0.25, pitch: 0.45 },
      snare: { body: 0.4, snap: 0.85, length: 0.3, tone: 0.55, color: 0.7 },
      hat: { bright: 0.7, tone: 0.65 },
      '808': { length: 0.7, slide: 0.55, glide: 0.4, drive: 0.4 },
    },
    gains: { hat: -11 },
    steps: {
      kick: 'X...........  ......X.....',
      snare: '......X.....  ......X..o..',
      hat: 'x.xx.x.x.xx.  x.x.xx.x.x.x',
      '808': 'X.....x.....  ...X....x...',
    },
    notes: [0, 3, -2, -4],
  },
  house: {
    name: 'House',
    bpm: 124,
    human: 0.1,
    kit: {
      kick: { punch: 0.55, length: 0.4, pitch: 0.35, drive: 0.15 },
      clap: { spread: 0.5, length: 0.35, tone: 0.45, room: 0.35 },
      hat: { bright: 0.65 },
      openhat: { open: 0.5, bright: 0.65 },
    },
    steps: {
      kick: 'X...X...X...X...',
      clap: '....X.......X...',
      hat: 'x.o.x.o.x.o.x.o.',
      openhat: '..x...x...x...x.',
    },
  },
  dembow: {
    name: 'Dembow',
    bpm: 95,
    human: 0.1,
    kit: {
      kick: { punch: 0.65, length: 0.35, pitch: 0.35, drive: 0.25 },
      snare: { body: 0.55, snap: 0.6, length: 0.25, tone: 0.45 },
      hat: { bright: 0.55 },
    },
    steps: {
      kick: 'X...X...X...X...',
      snare: '...x..x....x..x.',
      hat: 'x.x.x.x.x.x.x.x.',
    },
  },
  afro: {
    name: 'Afrobeats',
    bpm: 105,
    swing: 0.2,
    human: 0.2,
    kit: {
      kick: { punch: 0.5, length: 0.35, pitch: 0.35 },
      clap: { spread: 0.4, length: 0.3 },
      hat: { bright: 0.5 },
      perc: { pitch: 0.55, length: 0.3, metal: 0.15 },
      rim: { pitch: 0.55 },
    },
    steps: {
      kick: 'X.....X...X.....',
      clap: '....X.......X...',
      hat: 'x.xxx.xxx.xxx.xx',
      perc: '..x..x....x..x..',
      rim: '...x.....x......',
    },
  },
  breakbeat: {
    name: 'Breakbeat',
    bpm: 136,
    swing: 0.15,
    human: 0.2,
    bars: 2,
    kit: {
      kick: { punch: 0.6, length: 0.3, pitch: 0.35, drive: 0.3 },
      snare: { body: 0.6, snap: 0.75, length: 0.4, tone: 0.4, color: 0.55 },
      hat: { bright: 0.55 },
    },
    steps: {
      kick: 'X.X.......XX....  X.X.......X.....',
      snare: '....X..o.o..X..o  ....X..o.o....X.',
      hat: 'x.x.x.x.x.x.x.x.  x.x.x.x.x.x.x.x.',
    },
  },
  soul: {
    name: 'Soul chop',
    bpm: 92,
    swing: 0.3,
    human: 0.2,
    bars: 2,
    kit: {
      kick: { punch: 0.85, length: 0.35, pitch: 0.3, drive: 0.5, click: 0.5 },
      snare: { body: 0.75, snap: 0.75, length: 0.4, tone: 0.35, color: 0.45 },
      hat: { bright: 0.45 },
      openhat: { open: 0.6, bright: 0.45 },
    },
    gains: { snare: 0 },
    steps: {
      kick: 'X..x......X.x...  X..x......X.....',
      snare: '....X.......X...  ....X.......X...',
      hat: 'x.x.x.x.x.x.x.x.  x.x.x.x.x.x.x...',
      openhat: '................  ..............x.',
    },
  },
}

export const PRESET_LIST = Object.entries(DRUM_PRESETS).map(([key, p]) => ({ key, name: p.name, bpm: p.bpm, group: p.group ?? 'Styles' }))
