/**
 * The project format. Plain data only (no AudioBuffers, no functions), so it can be
 * saved to browser storage now and as a file on disk later (Electron).
 *
 * Sound is set at three levels, combined in this order (see sound.ts):
 *   Song sound → Cut sound (pad) → Clip sound (playlist item)
 */
export type Id = string

/** Every way a sound can be changed. Each level stores only what it changes (SoundPatch). */
export type SoundSettings = {
  /** Volume in dB. Levels add up. */
  gain: number
  /** -1 left … 1 right. Levels add up. */
  pan: number
  /** Semitones. Levels add up. */
  pitch: number
  /** Length factor: 1 = original, 2 = twice as long (slower). Levels multiply. */
  stretch: number
  /** true = tape style: pitch also changes speed (no stretching). Last level that sets it wins. */
  repitch: boolean
  /** Formant shift in semitones (voice character). Levels add up. Needs repitch off. */
  formant: number
  /** Play backwards. Each level that sets it flips it. */
  reverse: boolean
  /** Seconds. Last level that sets it wins. */
  fadeIn: number
  fadeOut: number
  /** High-pass cutoff in Hz (0 = off). The highest wins; negative replaces the cut from above (see cutValue in sound.ts). */
  lowCut: number
  /** Low-pass cutoff in Hz (0 = off). The lowest wins; negative replaces the cut from above. */
  highCut: number
  /** Effects, in order. Each level adds its own after the level above (song → pad → clip). */
  fx: FxSlot[]
  /** Pads: one-shot plays to the end, gate stops when you let go. */
  mode: 'oneshot' | 'gate'
  /** Stretch the song to the project tempo (needs the song's BPM). */
  matchTempo: boolean
}
export type SoundPatch = Partial<SoundSettings>

export type FxType =
  | 'eq' | 'saturation' | 'distortion' | 'vintage' | 'punch' | 'room' | 'bitcrush' | 'compress' | 'pump' | 'reverb' | 'delay'
  | 'chorus' | 'phaser' | 'flanger' | 'vinyl' | 'tape' | 'lofi' | 'stutter' | 'tapestop' | 'width'
/** One effect in a sound's effect list. Params are 0…1 unless the effect says otherwise. */
export type FxSlot = { id: Id; type: FxType; on: boolean; p: Record<string, number> }

/** A piece of a song that lives on a pad. */
export type Cut = {
  start: number
  end: number
  name?: string
  sound: SoundPatch
  /** Made of several pieces: start and end then count in these laid-out pieces, not in the song. */
  joined?: Joined
  /** Markers of a joined part, counted in its pieces (others use the song's). */
  marks?: number[]
}

/**
 * Pieces laid out in time (seconds). from/to: the part of the song (or of `of`, when the pieces were
 * cut from a pad that was itself made of pieces). tape: pitch changes the piece's length.
 * stretch: how much longer it plays at the same pitch. fx: its own effects; they ring out past its end.
 */
export type Joined = { parts: JoinedPart[]; length: number; of?: Joined }
export type JoinedPart = { from: number; to: number; at: number; len: number; reverse: boolean; gain: number; pitch: number; tape: boolean; stretch?: number; fx?: FxSlot[] }

export type Song = {
  id: Id
  name: string
  duration: number
  bpm: number | null
  /** e.g. "A minor" (filled in by key detection). */
  key: string | null
  color: string
  sound: SoundPatch
  /** 16 pad slots (numpad mode uses the first 9). null = empty pad. */
  pads: (Cut | null)[]
  /** "Cut a section" chopping: the section and its cut points (writes into pads). */
  section: { start: number; end: number }
  sectionCuts: number[]
  /** Markers (seconds), see project/marks.ts. */
  marks?: number[]
  /** Set on stems: the song this stem was split from, and which part it is. */
  stemOf?: Id
  stem?: 'drums' | 'bass' | 'vocals' | 'other'
  /** A stem made cleaner with "Clean up stem". */
  cleaned?: boolean
  /** Set on drum kits made in the app: each pad's drum sound (the audio is made from these). */
  drums?: (DrumVoice | null)[]
  /** Set on uploaded drum kits: every sound in the kit's audio (pads hold some of them). */
  sounds?: { name: string; start: number; end: number; group?: string }[]
  /** Set when it was found with the search: its page, who made it and the license, to give credit. */
  from?: { url: string; by?: string; license?: string }
  /** Set on basslines: the audio is made from this. */
  bass?: Bass
}

export type BassSound = 'sub' | '808' | 'guitar' | 'synth'
/** One note of a bassline. pitch: MIDI number (36 = C2). v: how loud, 0…1. Notes never overlap; notes that touch slide into each other. */
export type BassNote = { id: Id; beat: number; length: number; pitch: number; v: number }
/** A bassline: its notes and settings. Its volume is the song's own gain. */
export type Bass = {
  notes: BassNote[]
  /** Length in beats (whole bars of four). It repeats. */
  length: number
  sound: BassSound
  /** 0…1 each. */
  p: { tone: number; drive: number; length: number; glide: number }
  /** What it plays to: a pad, or a clip of it that was cut up. */
  chop?: { songId: Id; pad: number; clip?: Id }
  /** Where its kicks come from: a beat, or hits found in the chop (beats). */
  kick: { pattern?: Id; hits?: number[] }
  /** Duck: how far the bass and the chop go down on each kick (0…1), and how long they take to come back (seconds). */
  duck: { bass: number; chop: number; time: number }
  /** Bassline Ideas: simple 0 … 1 wild, and the number the last idea was made from. touched: notes were changed since. */
  idea: { wild: number; seed: number; touched?: boolean }
  /** You chose the key yourself: another chop doesn't change it. */
  keySet?: boolean
  /** Beats that ideas and accidents leave alone. */
  locks: number[]
}

export type DrumKind = 'kick' | '808' | 'snare' | 'clap' | 'hat' | 'tom' | 'rim' | 'perc' | 'crash'
/** A drum made from scratch: its kind and its knobs (0…1, the 808's note in semitones). */
export type DrumVoice = { kind: DrumKind; p: Record<string, number> }

export type TrackFx = {
  /** dB per band. */
  eq: { low: number; mid: number; high: number }
  /** 0..1 amounts. */
  comp: number
  saturation: number
  /** 0..1: hard distortion (older projects: missing = 0). */
  distortion?: number
  bitcrush: number
  vinyl: number
  /** Duck this track when another track plays (0 = off). */
  sidechain: { from: Id | null; amount: number }
}

export type AutomationParam = 'volume' | 'pan' | 'highCut' | 'saturation'
export type AutomationPoint = { beat: number; value: number }
export type AutomationLane = { param: AutomationParam; points: AutomationPoint[]; shown: boolean }

export type Track = {
  id: Id
  name: string
  color: string
  /** dB */
  volume: number
  pan: number
  mute: boolean
  solo: boolean
  fx: TrackFx
  automation: AutomationLane[]
}

/** One item in the playlist. Positions are in beats (quarter notes). */
export type Clip = {
  id: Id
  trackId: Id
  /** The pad it plays: song (or KIT_ID) + pad number. Unused for pattern clips. */
  songId: Id
  pad: number
  /** Set on pattern blocks: plays this pattern (repeating if the block is longer). */
  patternId?: Id
  start: number
  length: number
  /** Seconds trimmed from the start of the sound (resizing from the left). */
  offset: number
  /** Key into Arrangement.clipSounds. Ctrl+B copies share it until "Make unique". */
  soundRef: Id
  name?: string
  color?: string
  groupId?: Id
  /** Set once its pad was emptied or got another sound: what it played then (a part of this song). Without it, it plays the pad. */
  own?: { songId: Id; cut: Cut }
  /** Chopped: the clip plays these pieces of its sound one after another (the pad stays as it is). */
  chop?: Chop
}

/** A piece of a chopped clip: from/to are seconds into the pad's sound (source time). */
/** beat: where it starts, in beats from the clip start (free placement; missing = right after the one before). n: its number, which never changes. */
export type ChopSlice = { id: Id; from: number; to: number; beat?: number; n?: number; color?: string; mute?: boolean; reverse?: boolean; pitch?: number; gain?: number; stretch?: number; fx?: FxSlot[] }
/** orig: the clip's length and trim before it was chopped (for "Reset"). meter: what its pieces are fitted to (default: the arrangement's). */
export type Chop = { slices: ChopSlice[]; orig: { length: number; offset: number }; meter?: Meter }

export type Marker = { id: Id; beat: number; name: string }
/** Time signature from a bar onwards. The first one is always at bar 0. */
export type Meter = Pick<TimeSig, 'num' | 'den'>
export type TimeSig = { bar: number; num: number; den: number }

export type Arrangement = {
  id: Id
  name: string
  tracks: Track[]
  clips: Clip[]
  clipSounds: Record<Id, SoundPatch>
  markers: Marker[]
  timeSigs: TimeSig[]
  loop: { start: number; end: number; on: boolean }
}

export type MasterFx = {
  /** Output level in dB (-24..+6). */
  volume: number
  /**
   * Retired master effects (effects live on pads and clips now). Older project files still carry
   * them, so they stay readable here; nothing reads or writes them anymore.
   */
  room?: number
  tape?: number
  tone?: number
  glue?: number
  width?: number
}

export type Project = {
  version: 3
  bpm: number
  songs: Song[]
  arrangements: Arrangement[]
  arrangementId: Id
  master: MasterFx
  /** The Kit: pads taken from any song. */
  kit: Kit
  /** Recorded pad patterns. */
  patterns: Pattern[]
}

/** songId used for the Kit's pads. */
export const KIT_ID = 'kit'

/**
 * A Kit pad points at a pad of some song. Linked: it is that pad (edits go to the song's pad).
 * Unlinked: it has its own copy of the part and sound.
 */
export type KitPad = { songId: Id; pad: number; linked: boolean; cut?: Cut }
export type Kit = { pads: (KitPad | null)[] }

/** One hit in a pattern: which pad, when (beats from the pattern start), and optionally how long. */
/**
 * One press in a take. length: how long it plays (beats; unset = whole sound or until the pad's next hit).
 * gain (dB) and pitch (semitones) are on top of the pad's sound; trim skips the start of the sound and
 * fadeIn/fadeOut soften its edges (all three in played seconds). ext: seconds of the song after the pad's
 * end that this hit plays too (made longer than the pad).
 * chance: 0..1, how likely it plays each time round (missing = always). mute: it doesn't play at all.
 */
export type Hit = { id: Id; pad: number; beat: number; length?: number; gain?: number; pitch?: number; trim?: number; fadeIn?: number; fadeOut?: number; ext?: number; chance?: number; mute?: boolean }
export type Pattern = {
  id: Id
  name: string
  color: string
  /** Whose pads it plays: a song id or KIT_ID. */
  bank: Id
  /** Length in beats. */
  length: number
  hits: Hit[]
  /** Set on beats made in the step sequencer. The hits are made from it. */
  seq?: Seq
  /**
   * Set on piano takes: every hit plays this pad, at its own pitch (semitones), and notes ring together.
   * tune: which real note the pad's own sound is, in semitones from C4 (detected, or set by hand; missing = unknown, shown as C4).
   */
  piano?: { pad: number; root?: number; scale?: string; tune?: number }
}

/** One step of a beat: how loud (0…1) and a roll (2–4 quick hits in the step). */
/** v = how loud, r = a roll of 2-4, n = note in semitones (808s and other tuned parts). */
export type SeqCell = { v: number; r?: number; n?: number }
export type Seq = {
  /** Steps per beat: 4 = sixteenths, 3 = triplets, 8 = thirty-seconds. */
  res: number
  bars: number
  /** 0…1: pushes every second step later. */
  swing: number
  /** 0…1: small random timing and volume changes, like a person playing. */
  human: number
  rows: { pad: number; steps: (SeqCell | null)[] }[]
  /** The style it started from. */
  style?: string
  /** Pads whose rows were removed (they don't come back by themselves). */
  hidden?: number[]
}

/** Audio that belongs to a song. Not part of the saved project data (stored separately). */
export type Media = { blob: Blob; buffer: AudioBuffer }
