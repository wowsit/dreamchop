import { useStore, type State } from '../store'
import { isOpen, useDeck, type Kind } from './deck'

const songOf = (s: State) => (s.kitOpen ? undefined : s.project.songs.find((x) => x.id === s.songId))
const kindOf = (s: State): Kind => {
  const song = songOf(s)
  return song && (song.drums || song.sounds) ? 'drums' : 'song'
}

/** Songs and drum kits each keep their own window layout. Going to a drum kit also opens its beat. */
export function startLayouts() {
  const follow = (s: State) => {
    const kind = kindOf(s)
    useDeck.getState().show(kind)
    if (kind !== 'drums' || !isOpen(useDeck.getState(), 'beat')) return
    const mine = s.project.patterns.filter((p) => p.bank === s.songId && !p.piano)
    const beat = mine.find((p) => p.id === s.patternId) ?? mine.find((p) => p.seq) ?? mine[0]
    if (beat && (beat.id !== s.patternId || !s.takeEditor)) useStore.setState({ patternId: beat.id, takeEditor: true })
  }
  follow(useStore.getState())
  useStore.subscribe((s, prev) => {
    if (s.songId !== prev.songId || s.kitOpen !== prev.kitOpen) follow(s)
  })
}
