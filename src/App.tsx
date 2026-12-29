import { stopAllPads } from './audio/engine'
import { KitSounds } from './components/KitSounds'
import { backgroundPause } from './audio/pause'
import { KitChooser, KitInspector } from './components/Kit'
import { PatternStrip } from './components/Pattern'
import { TakeEditor } from './components/TakeEditor'
import { useEffect } from 'react'
import { currentArrangement, padForKey, useStore } from './store'
import { TopBar } from './components/TopBar'
import { Import } from './components/Import'
import { Waveform } from './components/Waveform'
import { PadInspector, Pads, pressPad, releasePad } from './components/Pads'
import { Picker } from './components/Picker'
import { Library } from './components/Library'
import { MasterPanel } from './components/Modules'
import { ClipInspector, Playlist } from './components/Playlist'
import { Mixer } from './components/Mixer'
import { Automation } from './components/Automation'
import * as pl from './project/playlist'
import { livePosition, togglePlaylist } from './audio/transport'
import { toggleRecording } from './audio/recorder'
import { ChopWindow } from './components/ChopWindow'
import { Desk, Dock, Win } from './components/Desk'

const typing = (el: EventTarget | null) => {
  const e = el as HTMLInputElement | null
  if (!e) return false
  if (e.isContentEditable) return true
  return (e.tagName === 'INPUT' && e.type !== 'range' && e.type !== 'checkbox') || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT'
}

export default function App() {
  const hasSongs = useStore((s) => s.project.songs.length > 0)
  const isKit = useStore((s) => !!s.project.songs.find((x) => x.id === s.songId)?.drums)
  const adding = useStore((s) => s.adding)
  const hasSong = useStore((s) => !!s.songId && !!s.media[s.songId])
  const pick = useStore((s) => s.options.chopStyle === 'pick')
  const picking = useStore((s) => s.picking !== null)
  const advanced = useStore((s) => s.options.advanced)
  const kitOpen = useStore((s) => s.kitOpen)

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
      if (st.picking !== null || st.adding) return
      const ctrl = e.ctrlKey || e.metaKey
      const k = e.key.toLowerCase()
      // Playlist shortcuts.
      if (e.shiftKey && !ctrl && k === 'r' && !e.repeat) {
        e.preventDefault()
        return void toggleRecording()
      }
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault()
        return void togglePlaylist()
      }
      if (e.altKey && k === 't') {
        e.preventDefault()
        return pl.addMarker(pl.snap(livePosition()))
      }
      if (ctrl && k === 'e') {
        // Split at the playhead: the selected clips, or every clip under it.
        e.preventDefault()
        const at = pl.snap(livePosition())
        const under = currentArrangement(st).clips.filter((c) => c.start < at && at < c.start + c.length).map((c) => c.id)
        return void pl.splitClips(st.selectedClips.length ? st.selectedClips : under, at)
      }
      // Ctrl+D (like FL Studio): no time selection, so nothing loops.
      if (ctrl && k === 'd') {
        e.preventDefault()
        return pl.setLoop({ on: false })
      }
      if (ctrl && k === 'b') {
        e.preventDefault()
        return pl.duplicateClips(st.selectedClips)
      }
      if (ctrl && k === 'c' && st.selectedClips.length) return pl.copyClips(st.selectedClips)
      if (ctrl && k === 'v' && pl.hasClipboard()) {
        e.preventDefault()
        return pl.pasteClips(pl.snap(livePosition()))
      }
      if (ctrl && k === 'a') {
        e.preventDefault()
        return st.set({ selectedClips: currentArrangement(st).clips.map((c) => c.id) })
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.selectedClips.length) {
        e.preventDefault()
        return pl.deleteClips(st.selectedClips)
      }
      if (e.key === 'Escape') return st.set({ selectedClips: [], editing: st.editing?.level === 'clip' ? null : st.editing })
      if (e.repeat || ctrl || e.metaKey || e.altKey) return
      if (!st.songId && !st.kitOpen) return
      const i = padForKey(st.options.layout, e.key)
      if (i >= 0) pressPad(i)
    }
    const onUp = (e: KeyboardEvent) => {
      const st = useStore.getState()
      const i = padForKey(st.options.layout, e.key)
      if (i >= 0) releasePad(i)
    }
    // Clicking an empty spot stops a pad that is still sounding.
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null
      if (e.button !== 0 || !t?.closest) return
      if (t.closest('.pad, button, input, select, textarea, a, label, [role="button"], [role="dialog"], [role="menu"], [draggable="true"], .win-bar, .win-rs, .dock, .pl-scroll, .pattern, .picker, .inspector, .take-editor, .fx-rack, .pl-menu')) return
      stopAllPads()
      backgroundPause()
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onUp)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onUp)
    }
  }, [])

  return (
    <div className="app">
      {!hasSongs || adding ? (
        <>
          <TopBar />
          <Import />
        </>
      ) : (
        <>
          <Desk>
            <Win id="bar" closable={false}>
              <TopBar>
                <Dock />
              </TopBar>
            </Win>
            <Win id="library">
              <Library />
            </Win>
            <Win id="song">{hasSong && !pick && !kitOpen && !isKit && <Waveform />}</Win>
            <Win id="pads">
              {(hasSong || kitOpen) && (
                <section className="panel pad-panel">
                  <Pads />
                  {kitOpen ? <KitInspector /> : <PadInspector />}
                  <KitSounds />
                  <PatternStrip />
                </section>
              )}
            </Win>
            <Win id="beat">{(hasSong || kitOpen) && <TakeEditor />}</Win>
            <Win id="playlist">
              <Playlist />
            </Win>
            <Win id="clip">
              <ClipInspector />
            </Win>
            <Win id="automation">
              <Automation />
            </Win>
            <Win id="mixer">
              <Mixer />
            </Win>
            <Win id="output">
              {!advanced && (
                <section className="panel">
                  <div className="panel-head">
                    <h2>Output</h2>
                  </div>
                  <MasterPanel />
                </section>
              )}
            </Win>
          </Desk>
          <ChopWindow />
        </>
      )}
      {hasSong && picking && <Picker />}
      <KitChooser />
    </div>
  )
}
