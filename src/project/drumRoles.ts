import type { Role } from './drumPresets'

/** Which role a pad is, from its name (for using styles on kits that weren't made here). */
export function roleOfName(name: string | undefined): Role | null {
  const n = (name ?? '').toLowerCase()
  if (/open/.test(n) && /hat|hh/.test(n)) return 'openhat'
  if (/808|sub|bass/.test(n)) return '808'
  if (/kick|bd|bass ?drum/.test(n)) return 'kick'
  if (/snare|sd/.test(n)) return 'snare'
  if (/clap/.test(n)) return 'clap'
  if (/hat|hh/.test(n)) return 'hat'
  if (/tom/.test(n)) return 'tom'
  if (/rim/.test(n)) return 'rim'
  if (/crash|cymbal/.test(n)) return 'crash'
  if (/perc|bell|conga|shaker/.test(n)) return 'perc'
  return null
}
