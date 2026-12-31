import type { ReactNode } from 'react'
import { useStore, type Id } from '../store'
import { Button } from '../ui/parts'
import { WinTools } from './Deck'
import { patchAt, resetSound, type SoundLevel } from './SoundEditor'

/**
 * The header of every window that edits a sound (a pad, a Kit pad, a song, a clip): color, name and
 * length on the left; Reset, Export, what is special here, then Clear or Delete on the right.
 */
export function SoundHeader({ win, color, name, placeholder, onName, seconds, songId, at, onExport, remove, children }: {
  win: 'padset' | 'clip'
  color: string
  name: string
  placeholder?: string
  onName: (v: string) => void
  seconds?: number
  songId: Id
  at: SoundLevel
  onExport?: () => void
  remove?: { label: string; title: string; run: () => void }
  children?: ReactNode
}) {
  const changed = useStore((s) => Object.keys(patchAt(s.project, songId, at) ?? {}).length > 0)
  return (
    <>
      <WinTools win={win} slot="title">
        <span className="swatch" style={{ background: color }} aria-hidden />
        <input
          className="sound-name"
          value={name}
          placeholder={placeholder}
          aria-label="Name"
          title="Name"
          size={Math.min(24, Math.max(5, (name || placeholder || '').length + 1))}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
          }}
          onChange={(e) => onName(e.target.value)}
          onBlur={() => useStore.getState().endGesture()}
        />
        {seconds !== undefined && <span className="mono">{seconds.toFixed(2)} s</span>}
      </WinTools>
      <WinTools win={win}>
        <Button look="quiet" disabled={!changed} onClick={() => resetSound(songId, at)} title="Clear every sound change made here and go back to how it was.">
          Reset
        </Button>
        {onExport && (
          <Button onClick={onExport} title="Download this sound as a WAV file">
            Export
          </Button>
        )}
        {children}
        {remove && (
          <Button look="danger" onClick={remove.run} title={remove.title}>
            {remove.label}
          </Button>
        )}
      </WinTools>
    </>
  )
}
