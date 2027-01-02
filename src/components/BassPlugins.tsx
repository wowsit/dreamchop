import type { ReactNode } from 'react'
import { accident, reroll, setBass, setWild } from '../project/bass'
import type { Id, Song } from '../project/types'
import { ms, pct } from '../ui/format'
import { Button } from '../ui/parts'
import { ValueControl } from '../ui/ValueControl'

/** The three bass plugins. Each one only writes notes or settings you can change afterwards. */

const Plugin = ({ name, title, children }: { name: string; title: string; children: ReactNode }) => (
  <section className="bass-card" aria-label={name}>
    <h3 title={title}>{name}</h3>
    <div>{children}</div>
  </section>
)

export function Ideas({ song, roots }: { song: Song; roots: number[] | undefined }) {
  const { wild } = song.bass!.idea
  return (
    <Plugin name="Bassline ideas" title="Writes a bassline from the key, the chop and the kicks. Locked beats stay">
      <ValueControl label="Simple – Wild" value={wild} min={0} max={1} def={0.3} format={pct} onChange={(v) => setWild(song.id, v, roots)} title="How busy the ideas are. Notes you changed yourself stay until you reroll" />
      <Button look="main" icon="dice" onClick={() => reroll(song.id, roots)} title="Another bassline. Locked beats stay">
        Reroll
      </Button>
    </Plugin>
  )
}

export function Duck({ song }: { song: Song }) {
  const { duck } = song.bass!
  const set = (k: keyof typeof duck) => (v: number) => setBass(song.id, (b) => void (b.duck[k] = v), `bassduck-${k}`)
  return (
    <Plugin name="Duck" title="On each kick it gets quieter for a moment, so the kick comes through">
      <ValueControl label="Bass" value={duck.bass} min={0} max={1} def={0} format={pct} onChange={set('bass')} title="How far the bass goes down on each kick" />
      <ValueControl label="Chop" value={duck.chop} min={0} max={1} def={0} format={pct} onChange={set('chop')} disabled={!song.bass!.chop} title="How far the chop goes down on each kick" />
      <ValueControl label="Time" value={duck.time} min={0.05} max={0.6} def={0.18} format={ms} onChange={set('time')} disabled={!duck.bass && !duck.chop} title="How long it takes to come back" />
    </Plugin>
  )
}

export function Accident({ song, onChanged }: { song: Song; onChanged: (ids: Id[]) => void }) {
  return (
    <Plugin name="Happy accident" title="Changes a few notes a little. Locked beats stay">
      <Button look="main" icon="dice" disabled={!song.bass!.notes.length} onClick={() => onChanged(accident(song.id))} title="A few small changes, always in the key. Locked beats stay">
        Surprise
      </Button>
    </Plugin>
  )
}
