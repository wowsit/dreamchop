import { useEffect, useRef, useState } from 'react'
import { currentArrangement, useSong, useStore } from '../store'
import { encodeMp3, renderMix, renderStems, withBusy } from '../audio/exportMix'
import { download, wavBlob } from '../audio/render'
import { renderForExport } from '../audio/renderSound'
import { padSound } from '../project/sound'
import { Options } from './Options'
import { exportProject, openProject } from '../project/projectFile'

export function TopBar({ children }: { children?: React.ReactNode }) {
  const song = useSong()
  const hasSongs = useStore((s) => s.project.songs.length > 0)
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const advanced = useStore((s) => s.options.advanced)
  const hasClips = useStore((s) => currentArrangement(s).clips.length > 0)
  const projectInput = useRef<HTMLInputElement>(null)
  const loopOn = useStore((s) => currentArrangement(s).loop.on)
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

  const baseName = () => useStore.getState().project.songs[0]?.name ?? 'DreamChop'

  function exportSong(kind: 'wav' | 'mp3' | 'loop') {
    setOpen(false)
    void withBusy(async () => {
      const buf = await renderMix({ loopOnly: kind === 'loop' })
      if (kind === 'mp3') download(encodeMp3(buf, useStore.getState().options.mp3Kbps), `${baseName()}.mp3`)
      else download(wavBlob(buf), `${baseName()}${kind === 'loop' ? ' - loop' : ''}.wav`)
    })
  }

  function exportStems() {
    setOpen(false)
    void withBusy(async () => {
      const stems = await renderStems()
      stems.forEach((s, i) => setTimeout(() => download(wavBlob(s.buffer), `${baseName()} - ${s.name}.wav`), i * 250))
    })
  }

  const empty = hasClips ? undefined : 'Put something in the playlist first'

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
      {children}
      <div className="spacer" />
      <button className="btn ghost" onClick={() => projectInput.current?.click()} title="Open a project file (.dreamchop) someone sent you">
        Open
      </button>
      <input
        ref={projectInput}
        type="file"
        hidden
        accept=".dreamchop,.zip"
        onChange={async (e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          if (hasSongs && !window.confirm('Open this project? It replaces the project you have open now.')) return
          useStore.getState().set({ busy: 'Opening project…', error: null })
          try {
            await openProject(f)
          } catch (err) {
            useStore.getState().fail((err as Error).message)
          } finally {
            useStore.getState().set({ busy: null })
          }
        }}
      />
      {(song || hasClips) && (
        <div className="menu" ref={menu}>
          <button className="btn" onClick={() => setOpen(!open)}>
            Export
          </button>
          {open && (
            <div className="menu-list">
              <button onClick={() => exportSong('wav')} disabled={!hasClips} title={empty}>
                Song (.wav)
              </button>
              <button onClick={() => exportSong('mp3')} disabled={!hasClips} title={empty}>
                Song (.mp3)
              </button>
              {loopOn && (
                <button onClick={() => exportSong('loop')} disabled={!hasClips} title={empty}>
                  Loop only (.wav)
                </button>
              )}
              {advanced && (
                <button onClick={exportStems} disabled={!hasClips} title={empty}>
                  Stems, one per track (.wav)
                </button>
              )}
              {song && <button onClick={exportChops}>This song's pads (.wav)</button>}
              <button onClick={() => withBusy(exportProject)} title="Everything (songs, pads, drums, beats, playlist) in one file to send to someone">
                Whole project (.dreamchop)
              </button>
            </div>
          )}
        </div>
      )}
      <Options />
    </header>
  )
}
