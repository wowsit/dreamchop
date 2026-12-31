/**
 * The `accept` of a file button. Phones hide or grey out files whose type they don't know (often MP3s
 * from downloads or cloud apps, always .dreamchop), so there every file can be chosen; one that can't
 * be read says so after choosing it.
 */
export const fileTypes = (types: string): string | undefined => (matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1 ? undefined : types)
