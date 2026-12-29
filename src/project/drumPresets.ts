import type { DrumKind } from './types'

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
  /** Tempo it is made for (shown, not forced). */
  bpm: number
  /** Knob changes per part, on top of the defaults. */
  kit: Partial<Record<Role, Record<string, number>>>
  gains?: Partial<Record<Role, number>>
  /** One character per step: . off, o soft, x normal, X loud, 2/3/4 a roll. */
  steps: Partial<Record<Role, string>>
  res?: number
  bars?: number
  swing?: number
  human?: number
}

export const DRUM_PRESETS: Record<string, DrumPreset> = {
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

export const PRESET_LIST = Object.entries(DRUM_PRESETS).map(([key, p]) => ({ key, name: p.name, bpm: p.bpm }))
