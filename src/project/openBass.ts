import { listenOnce } from '../audio/bassMix'
import { currentArrangement, useStore } from '../store'
import { useDeck } from '../ui/deck'
import { newBass } from './bass'
import { resolvePad } from './sound'
import { KIT_ID, type Bass, type Clip, type Id, type Project } from './types'

/** Opening the Bass window, and starting a new bass from what you are working on. */

/** The window, on top of the others. */
export const showBass = () => useDeck.getState().popOut('bass')

export function openBass(id: Id) {
  useStore.getState().set({ bass: id, adding: false })
  showBass()
}

type Chop = NonNullable<Bass['chop']>
/** A clip as a chop. Its own pieces or sound count, so the clip itself is kept. */
export const chopOf = (c: Clip): Chop => ({ songId: c.songId, pad: c.pad, ...(c.chop || c.own ? { clip: c.id } : {}) })
const isChop = (p: Project, c: Clip) => {
  const song = p.songs.find((s) => s.id === (c.own?.songId ?? c.songId))
  return !c.patternId && !song?.bass && !song?.drums && !song?.sounds && (!!c.own || !!resolvePad(p, c.songId, c.pad))
}

/** Every chop a bass can play to, the cut-up clips first. */
export function chops(p: Project, clips: Clip[]): { chop: Chop; name: string; group: string }[] {
  const nameOf = (songId: Id, pad: number) => resolvePad(p, songId, pad)?.cut.name ?? `Pad ${pad + 1}`
  const cutUp = clips.filter((c) => (c.chop || c.own) && isChop(p, c)).map((c, i) => ({ chop: chopOf(c), name: c.name ?? `${nameOf(c.songId, c.pad)} · ${i + 1}`, group: 'Chopped clips' }))
  const songs = p.songs.filter((s) => !s.bass && !s.drums && !s.sounds)
  return [
    ...cutUp,
    ...songs.flatMap((s) => s.pads.flatMap((c, pad) => (c ? [{ chop: { songId: s.id, pad }, name: c.name ?? `Pad ${pad + 1}`, group: s.name }] : []))),
    ...p.kit.pads.flatMap((k, pad) => (k && resolvePad(p, KIT_ID, pad) ? [{ chop: { songId: KIT_ID, pad }, name: nameOf(KIT_ID, pad), group: 'Kit' }] : [])),
  ]
}

/** The chop you are working on: the selected clip, the selected pad, else the open song's first chop (in the playlist, then on the pads), else any. */
export function bestChop(): Chop | undefined {
  const s = useStore.getState()
  const clips = [...currentArrangement(s).clips].sort((a, b) => a.start - b.start).filter((c) => isChop(s.project, c))
  const picked = clips.find((c) => s.selectedClips.includes(c.id))
  if (picked) return chopOf(picked)
  const all = chops(s.project, [])
  const open = all.filter((c) => c.chop.songId === (s.kitOpen ? KIT_ID : s.songId))
  const here = clips.find((c) => c.songId === s.songId && !s.kitOpen) ?? (open.length ? undefined : clips[0])
  return open.find((c) => c.chop.pad === s.selectedPad)?.chop ?? (here && chopOf(here)) ?? (open[0] ?? all[0])?.chop
}

let working = false
/** + Bass: listen to the chop and open a first bassline for it. */
export async function startBass() {
  if (working) return
  working = true
  const s = useStore.getState()
  s.set({ busy: 'Listening to your chop…', error: null })
  try {
    const chop = bestChop()
    openBass(newBass(chop, await listenOnce(chop, null)))
  } catch (e) {
    console.error(e)
    useStore.getState().fail('The bass could not be made. Try again.')
  } finally {
    working = false
    useStore.getState().set({ busy: null })
  }
}
