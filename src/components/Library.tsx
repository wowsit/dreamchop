import { useStore } from '../store'

/** The songs you are sampling. Pick one to see and play its pads. */
export function Library() {
  const songs = useStore((s) => s.project.songs)
  const songId = useStore((s) => s.songId)
  const set = useStore((s) => s.set)
  return (
    <nav className="library" aria-label="Songs">
      {songs.map((s) => (
        <button
          key={s.id}
          className={`song-tab ${s.id === songId ? 'on' : ''}`}
          style={{ '--c': s.color } as React.CSSProperties}
          onClick={() => set({ songId: s.id, selectedPad: null, editing: null, picking: null })}
          title={s.name}
        >
          <span className="dot" />
          <span className="song-tab-name">{s.name}</span>
          <span className="muted mono">
            {s.bpm ? `${Math.round(s.bpm)} BPM` : ''}
            {s.key ? ` · ${s.key}` : ''}
          </span>
        </button>
      ))}
      <button className="add" onClick={() => set({ adding: true, error: null })}>
        <span className="plus">+</span> Add song
      </button>
    </nav>
  )
}
