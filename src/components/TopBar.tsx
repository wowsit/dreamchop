import { useEffect, useRef, useState } from 'react'
import { padChops, useStore } from '../store'
import { download, renderBeat, wavBlob } from '../audio/render'
import { sliceBuffer } from '../audio/sounds'
import { stop } from '../audio/engine'
import { Options } from './Options'

export function TopBar() {
  const source = useStore((s) => s.source)
  const bpm = useStore((s) => s.detectedBpm)
  const sequencer = useStore((s) => s.modules.sequencer)
  const set = useStore((s) => s.set)
  const [open, setOpen] = useState(false)
  const [working, setWorking] = useState(false)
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
    const { pads } = st
    if (!source) return
    padChops(st).forEach((c, i) =>
      c && setTimeout(
        () => download(wavBlob(sliceBuffer(source.buffer, c.start, c.end, pads[i].reverse)), `${source.name} - chop ${i + 1}.wav`),
        i * 250,
      ),
    )
  }

  async function exportLoop() {
    setOpen(false)
    setWorking(true)
    try {
      download(await renderBeat(4), `${source?.name ?? 'loop'} - loop.wav`)
    } finally {
      setWorking(false)
    }
  }

  return (
    <header className="topbar">
      <span className="wordmark">DreamChop</span>
      {source && (
        <>
          <span className="divider" />
          <span className="song" title={source.name}>
            {source.name}
          </span>
          <span className="muted mono">
            {source.buffer.duration.toFixed(0)}s{bpm ? ` · ${Math.round(bpm)} BPM` : ''}
          </span>
          <div className="spacer" />
          <div className="menu" ref={menu}>
            <button className="btn" onClick={() => setOpen(!open)} disabled={working}>
              {working ? 'Exporting…' : 'Export'}
            </button>
            {open && (
              <div className="menu-list">
                <button onClick={exportChops}>All chops (.wav)</button>
                <button onClick={exportLoop} disabled={!sequencer} title={sequencer ? '' : 'Add the sequencer first'}>
                  Loop, 4 bars (.wav)
                </button>
              </div>
            )}
          </div>
          <button
            className="btn ghost"
            onClick={() => {
              stop()
              set({ source: null, error: null })
            }}
          >
            New song
          </button>
        </>
      )}
      {!source && <div className="spacer" />}
      <Options />
    </header>
  )
}
