import { useEffect, useRef, useState } from 'react'
import { useSong, useStore } from '../store'
import { download, wavBlob } from '../audio/render'
import { renderForExport } from '../audio/renderSound'
import { padSound } from '../project/sound'
import { Options } from './Options'

export function TopBar() {
  const song = useSong()
  const hasSongs = useStore((s) => s.project.songs.length > 0)
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !menu.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  function exportChops() {
    setOpen(false)
    const st = useStore.getState()
    if (!song) return
    const media = st.media[song.id]
    if (!media) return
    song.pads.forEach((c, i) => {
      if (!c) return
      setTimeout(
        () =>
          renderForExport(media.buffer, c, padSound(song, i), song.bpm, st.project.bpm).then((b) =>
            download(wavBlob(b), `${song.name} - ${c.name ?? `pad ${i + 1}`}.wav`),
          ),
        i * 250,
      )
    })
  }

  return (
    <header className="topbar">
      <span className="wordmark">DreamChop</span>
      {hasSongs && (
        <>
          <span className="divider" />
          <button className="icon-btn ghost" onClick={() => useStore.getState().undo()} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
            ↶
          </button>
          <button className="icon-btn ghost" onClick={() => useStore.getState().redo()} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
            ↷
          </button>
        </>
      )}
      <div className="spacer" />
      {song && (
        <div className="menu" ref={menu}>
          <button className="btn" onClick={() => setOpen(!open)}>
            Export
          </button>
          {open && (
            <div className="menu-list">
              <button onClick={exportChops}>This song's pads (.wav)</button>
            </div>
          )}
        </div>
      )}
      <Options />
    </header>
  )
}
