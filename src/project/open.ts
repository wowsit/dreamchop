import { openable, useStore, type Id } from '../store'

/** What closes when you go to another song or to the Kit. */
const FRESH = { selectedPad: null, editing: null, picking: null, adding: false, error: null }

/** Go to a song or drum kit. */
export const openSong = (id: Id) => useStore.getState().set({ ...FRESH, songId: id, kitOpen: false })
/** Go to the Kit: your own bank with pads from any song. */
export const openKit = () => useStore.getState().set({ ...FRESH, kitOpen: true })
/** The screen for adding a song. */
export const openAdd = () => useStore.getState().set({ adding: true, error: null })

/** The song before or after the open one. */
export function stepSong(dir: 1 | -1) {
  const { project, songId } = useStore.getState()
  const list = openable(project.songs)
  if (list.length < 2) return false
  const i = list.findIndex((s) => s.id === songId)
  openSong(list[(i + dir + list.length) % list.length].id)
}
