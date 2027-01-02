/** The notes of an octave, from C. */
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
/** Every major and minor key, as songs write them. */
export const KEYS = NOTE_NAMES.flatMap((n) => [`${n} major`, `${n} minor`])
