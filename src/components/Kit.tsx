import { useMemo, useState } from 'react'
import { KIT_ID, NUMPAD_ORDER, PAD_COLORS, padCount, useStore, type Id } from '../store'
import { resolvePad } from '../project/sound'
import * as pat from '../project/patterns'
import { hit } from '../audio/engine'
import { exportPad } from '../audio/exportMix'
import { Dialog } from '../ui/Dialog'
import { Button, LabeledToggle } from '../ui/parts'
import { SoundEditor } from './SoundEditor'
import { SoundHeader } from './SoundHeader'
import './Kit.css'

/** Pad settings for a Kit pad: where it comes from, linked or not, and its sound. */
export function KitInspector() {
  const i = useStore((s) => s.selectedPad)
  const project = useStore((s) => s.project)
  const kp = i === null ? null : project.kit.pads[i]
  const r = i === null ? null : resolvePad(project, KIT_ID, i)
  const set = useStore((s) => s.set)

  if (i === null || !kp) return <div className="inspector empty-state" />
  const src = project.songs.find((s) => s.id === kp.songId)
  // Linked: the song's own pad is what gets changed.
  const [bank, pad] = kp.linked ? [kp.songId, kp.pad] : [KIT_ID, i]
  return (
    <div className="inspector">
      <SoundHeader
        win="padset"
        color={PAD_COLORS[i]}
        name={r?.cut.name ?? ''}
        placeholder={`Pad ${kp.pad + 1}`}
        onName={(v) =>
          useStore.getState().update((p) => {
            const c = kp.linked ? p.songs.find((s) => s.id === kp.songId)?.pads[kp.pad] : p.kit.pads[i]?.cut
            if (c) c.name = v || undefined
          }, `name-kit-${i}`)
        }
        seconds={r ? r.cut.end - r.cut.start : undefined}
        songId={bank}
        at={{ level: 'cut', pad }}
        onExport={() => void exportPad(KIT_ID, i)}
        remove={{ label: 'Clear', title: 'Empty this pad', run: () => (pat.clearKitPad(i), set({ selectedPad: null })) }}
      >
        <Button onClick={() => set({ kitPick: i })} title="Choose another pad for this place">
          Change pad
        </Button>
      </SoundHeader>
      <div className="kit-src">
        <span className="kit-dot" style={{ background: src?.color }} />
        <span className="kit-src-name" title={src?.name}>
          {src ? `${src.name.split(' - ')[0]} · pad ${kp.pad + 1}` : 'Song deleted'}
        </span>
        <LabeledToggle label="Linked" title="Linked: changes here change the song's pad too, and the other way round. Unlinked: this pad is its own copy." on={kp.linked} onChange={(v) => pat.setKitLinked(i, v)} />
      </div>
      <SoundEditor level="cut" pad={pad} songId={bank} />
    </div>
  )
}

/** Choose a pad from any song for a Kit pad. */
export function KitChooser() {
  const slot = useStore((s) => s.kitPick)
  const songs = useStore((s) => s.project.songs)
  const layout = useStore((s) => s.options.layout)
  const set = useStore((s) => s.set)
  const withPads = useMemo(() => songs.filter((s) => !s.bass && s.pads.some(Boolean)), [songs])
  const [songId, setSongId] = useState<Id | null>(null)
  const song = withPads.find((s) => s.id === songId) ?? withPads[0]

  if (slot === null) return null
  return (
    <Dialog label={`Choose a sound for Kit pad ${slot + 1}`} title={`Kit pad ${slot + 1}`} className="kit-chooser" onClose={() => set({ kitPick: null })}>
      <div className="kit-body">
        {withPads.length === 0 ? (
          <p className="muted">Chop a song first.</p>
        ) : (
          <>
            <div className="kit-songs">
              {withPads.map((s) => (
                <Button key={s.id} chosen={s.id === song?.id} onClick={() => setSongId(s.id)}>
                  <span className="kit-dot" style={{ background: s.color }} />
                  <span className="kit-src-name">{s.name}</span>
                </Button>
              ))}
            </div>
            <div className={`kit-grid ${layout}`}>
              {(layout === 'numpad' ? NUMPAD_ORDER : Array.from({ length: padCount(layout) }, (_, i) => i)).map((i) => ({ c: song?.pads[i], i })).map(({ c, i }) => song && (
                <button
                  key={i}
                  className={`kit-cell ${c ? '' : 'empty'}`}
                  disabled={!c}
                  style={{ '--c': PAD_COLORS[i] } as React.CSSProperties}
                  onMouseEnter={() => c && hit(song.id, i)}
                  onClick={() => {
                    pat.setKitPad(slot, song.id, i)
                    set({ kitPick: null, selectedPad: slot })
                  }}
                  title={c ? 'Hover to hear, click to use' : undefined}
                >
                  <span className="pad-n">{i + 1}</span>
                  {c?.name && <span className="pad-name">{c.name}</span>}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </Dialog>
  )
}
