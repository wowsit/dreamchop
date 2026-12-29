import { useEffect } from 'react'
import { padForKey, useStore } from './store'
import { TopBar } from './components/TopBar'
import { Import } from './components/Import'
import { Waveform } from './components/Waveform'
import { PadInspector, Pads, pressPad, releasePad } from './components/Pads'
import { Picker } from './components/Picker'
import { Library } from './components/Library'
import { MasterPanel } from './components/Modules'

const typing = (el: EventTarget | null) => {
  const e = el as HTMLInputElement | null
  if (!e) return false
  if (e.isContentEditable) return true
  return (e.tagName === 'INPUT' && e.type !== 'range' && e.type !== 'checkbox') || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT'
}

export default function App() {
  const hasSongs = useStore((s) => s.project.songs.length > 0)
  const adding = useStore((s) => s.adding)
  const hasSong = useStore((s) => !!s.songId && !!s.media[s.songId])
  const pick = useStore((s) => s.options.chopStyle === 'pick')
  const picking = useStore((s) => s.picking !== null)

  // Pad keys play pads (key up = let go, for gate mode). Ctrl+Z / Ctrl+Shift+Z undo and redo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e.target)) return
      const st = useStore.getState()
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        return e.shiftKey ? st.redo() : st.undo()
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        return st.redo()
      }
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      if (!st.songId || st.picking !== null || st.adding) return
      const i = padForKey(st.options.layout, e.key)
      if (i >= 0) pressPad(i)
    }
    const onUp = (e: KeyboardEvent) => {
      const st = useStore.getState()
      const i = padForKey(st.options.layout, e.key)
      if (i >= 0) releasePad(i)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onUp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onUp)
    }
  }, [])

  return (
    <div className="app">
      <TopBar />
      {!hasSongs || adding ? (
        <Import />
      ) : (
        <main className="workspace">
          <Library />
          {hasSong && !pick && <Waveform />}
          {hasSong && (
            <section className="panel pad-panel">
              <Pads />
              <PadInspector />
            </section>
          )}
          <section className="panel">
            <div className="panel-head">
              <h2>Master</h2>
            </div>
            <MasterPanel />
          </section>
        </main>
      )}
      {hasSong && picking && <Picker />}
    </div>
  )
}
