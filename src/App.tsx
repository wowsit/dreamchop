import { useEffect } from 'react'
import { padForKey, useStore } from './store'
import { togglePlay } from './audio/engine'
import { TopBar } from './components/TopBar'
import { Import } from './components/Import'
import { Waveform } from './components/Waveform'
import { PadInspector, Pads, pressPad } from './components/Pads'
import { Picker } from './components/Picker'
import { AddBar, EffectsPanel, Sequencer } from './components/Modules'

export default function App() {
  const hasSource = useStore((s) => !!s.source)
  const modules = useStore((s) => s.modules)
  const pick = useStore((s) => s.options.chopStyle === 'pick')
  const picking = useStore((s) => s.picking !== null)

  // Pad keys play pads. Space plays the sequencer (if added).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      const el = e.target as HTMLInputElement
      if (el.tagName === 'INPUT' && el.type !== 'range' && el.type !== 'checkbox') return
      const st = useStore.getState()
      if (!st.source || st.picking !== null) return
      const i = padForKey(st.options.layout, e.key)
      if (i >= 0) {
        pressPad(i)
      } else if (e.code === 'Space' && st.modules.sequencer) {
        e.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="app">
      <TopBar />
      {!hasSource ? (
        <Import />
      ) : (
        <main className="workspace">
          {!pick && <Waveform />}
          <section className="panel pad-panel">
            <Pads />
            <PadInspector />
          </section>
          {modules.sequencer && <Sequencer />}
          {modules.effects && <EffectsPanel />}
          <AddBar />
        </main>
      )}
      {hasSource && picking && <Picker />}
    </div>
  )
}
