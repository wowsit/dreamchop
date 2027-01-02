import { useEffect, useRef, useState } from 'react'
import { layerAudio, layerSig, listenOnce, LAYERS, type Layer } from '../audio/bassMix'
import { stopBass, toggleBass, useBassPlay } from '../audio/bassPlay'
import { BASS_SOUNDS, bassToPlaylist, setBars, setBass, setChop, setKey, setKick, setSound, type Heard } from '../project/bass'
import { lineKicks, patternKicks } from '../project/duck'
import { chops, openBass, startBass } from '../project/openBass'
import type { Bass as BassData, Id, Song } from '../project/types'
import { BPB } from '../project/util'
import { useArrangement, useStore } from '../store'
import { tip } from '../ui/actions'
import { confirm } from '../ui/Dialog'
import { bars, db, pct } from '../ui/format'
import { PlayIcon, StopIcon } from '../ui/icons'
import { useKeys } from '../ui/keys'
import { Menu, MenuItem, MenuLine } from '../ui/Menu'
import { Button, Dropdown, NameField, Segmented } from '../ui/parts'
import { ValueControl } from '../ui/ValueControl'
import { KEYS } from '../project/notes'
import { Accident, Duck, Ideas } from './BassPlugins'
import { BassRoll, bassKeys } from './BassRoll'
import { WinTools } from './Deck'
import './Bass.css'

/** The Bass window: the chop, its key, the kicks, the notes, the sound and the three plugins in one place. */
export function Bass() {
  const song = useStore((s) => s.project.songs.find((x) => x.id === s.bass && x.bass) ?? s.project.songs.find((x) => x.bass))
  useEffect(() => stopBass, [])
  if (!song)
    return (
      <section className="bass empty">
        <Button look="main" size="large" onClick={() => void startBass()} title="Make a bassline for the chop you are working on">
          New bass
        </Button>
      </section>
    )
  return <Editor key={song.id} song={song} />
}

const LAYER_NAMES: Record<Layer, string> = { chop: 'Chop', beat: 'Beat', bass: 'Bass' }

function Editor({ song }: { song: Song }) {
  const bass = song.bass!
  const project = useStore((s) => s.project)
  const media = useStore((s) => s.media)
  const arr = useArrangement()
  const playing = useBassPlay((s) => s.playing === song.id)
  const quiet = useBassPlay((s) => s.quiet)
  const [sel, setSel] = useState<Id | null>(null)
  const [fresh, setFresh] = useState<ReadonlySet<Id>>(new Set())
  const [heard, setHeard] = useState<Heard | null>(null)
  const [wave, setWave] = useState<AudioBuffer | null>(null)

  // Listen to the chop again when it, the key or the tempo changes.
  const chopSig = layerSig(song, 'chop')
  useEffect(() => {
    let gone = false
    void listenOnce(bass.chop, bass.length / BPB, song.key ?? undefined).then((h) => !gone && setHeard(h), () => {})
    void layerAudio(song, 'chop').then((b) => !gone && setWave(bass.chop ? b : null), () => {})
    return () => void (gone = true)
  }, [chopSig, song.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const roots = heard?.roots.length ? heard.roots : undefined

  const surprise = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(surprise.current), [])
  const onChanged = (ids: Id[]) => {
    setFresh(new Set(ids))
    clearTimeout(surprise.current)
    surprise.current = setTimeout(() => setFresh(new Set()), 2500)
  }

  /** The window's keys only work after a click in it. */
  const active = useRef(true)
  useEffect(() => {
    const on = (e: PointerEvent) => (active.current = !!(e.target as Element).closest?.('[data-win="bass"]'))
    window.addEventListener('pointerdown', on, true)
    return () => window.removeEventListener('pointerdown', on, true)
  }, [])
  useKeys('float', { 'bass.play': () => toggleBass(song.id), ...bassKeys(song, sel, setSel) }, { when: () => active.current })

  const list = chops(project, arr.clips)
  const idOf = (c: BassData['chop']) => (c ? `${c.clip ?? c.songId}:${c.pad}` : '')
  const mine = idOf(bass.chop)
  const groups = [...new Set(list.map((c) => c.group))]
  async function pickChop(v: string) {
    const c = list.find((x) => idOf(x.chop) === v)?.chop
    const h = await listenOnce(c, bass.length / BPB)
    setChop(song.id, c, h)
  }

  const beats = project.patterns.filter((p) => patternKicks(project, p.id)?.beats.length)
  const own = !bass.kick.pattern && JSON.stringify(bass.kick.hits ?? []) !== JSON.stringify(heard?.kicks ?? [])
  const knob = (k: keyof BassData['p'], label: string, title: string) => (
    <ValueControl label={label} value={bass.p[k]} min={0} max={1} def={BASS_SOUNDS.find((s) => s.v === bass.sound)!.p[k]} format={pct} title={title} onChange={(v) => setBass(song.id, (b) => void (b.p[k] = v), `bassknob-${k}`)} />
  )

  return (
    <section className="bass" aria-label="Bass">
      <WinTools win="bass" slot="title">
        <Title song={song} />
      </WinTools>
      <WinTools win="bass">
        <Button size="small" onClick={() => bassToPlaylist(song.id, heard ? heard.beats : 0)} title="Put it in the playlist under its chop. The chop and the beat come along if they aren't there yet">
          Add to playlist
        </Button>
      </WinTools>

      <div className="bass-bar">
        <Button look="main" className="only-icon" onClick={() => toggleBass(song.id)} aria-label={playing ? 'Stop' : 'Play'} title={tip(playing ? 'Stop' : 'Play chop, beat and bass together', 'bass.play')}>
          {playing ? <StopIcon /> : <PlayIcon />}
        </Button>
        <span className="bass-hear" role="group" aria-label="What you hear">
          {LAYERS.map((l) => (
            <Button key={l} size="small" on={!quiet[l]} disabled={(l === 'chop' && !bass.chop) || (l === 'beat' && !bass.kick.pattern)} onClick={() => useBassPlay.getState().toggle(l)} title={`Hear the ${LAYER_NAMES[l].toLowerCase()} in this window`}>
              {LAYER_NAMES[l]}
            </Button>
          ))}
        </span>
        <span className="spacer" />
        <label title="What the bass plays to">
          Chop
          <Dropdown label="Chop" value={list.some((c) => idOf(c.chop) === mine) ? mine : ''} onChange={(e) => void pickChop(e.target.value)}>
            <option value="">None</option>
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {list.filter((c) => c.group === g).map((c) => (
                  <option key={idOf(c.chop)} value={idOf(c.chop)}>
                    {c.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </Dropdown>
        </label>
        <label title={bass.keySet ? 'The key you chose' : 'The key found in the chop. Wrong? Pick another: notes outside it move to the nearest one that fits'}>
          Key
          <Dropdown label="Key" value={song.key ?? ''} onChange={(e) => setKey(song.id, e.target.value)}>
            {song.key && !KEYS.includes(song.key) && <option value={song.key}>{song.key}</option>}
            {KEYS.map((k) => (
              <option key={k} value={k}>
                {k === heard?.key ? `${k} (found)` : k}
              </option>
            ))}
          </Dropdown>
        </label>
        <label title="Where the kicks come from">
          Kicks
          <Dropdown label="Kicks" value={bass.kick.pattern ?? (own ? 'own' : 'chop')} onChange={(e) => setKick(song.id, e.target.value === 'chop' ? { hits: heard?.kicks ?? [] } : e.target.value === 'own' ? { hits: lineKicks(project, bass) } : { pattern: e.target.value })}>
            {beats.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="chop">From the chop</option>
            <option value="own">My own</option>
          </Dropdown>
        </label>
        <Dropdown label="Length in bars" title="How long the line is before it repeats" value={bass.length / BPB} onChange={(e) => setBars(song.id, Number(e.target.value))}>
          {[...new Set([1, 2, 4, 8, bass.length / BPB])].sort((a, b) => a - b).map((n) => (
            <option key={n} value={n}>
              {bars(n)}
            </option>
          ))}
        </Dropdown>
      </div>

      <BassRoll song={song} wave={media && wave} roots={bass.chop && roots ? roots : []} sel={sel} onSel={setSel} fresh={fresh} />

      <div className="bass-foot">
        <section className="bass-card sound" aria-label="Sound">
          <Segmented label="Sound" value={bass.sound} options={BASS_SOUNDS} onChange={(v) => setSound(song.id, v)} />
          <div>
            {knob('tone', 'Tone', 'Dark to bright')}
            {knob('drive', 'Drive', 'Clean to rough. Also makes it audible on small speakers')}
            {knob('length', 'Length', 'Short and tight, or long')}
            {knob('glide', 'Glide', 'Notes that touch slide into each other')}
            <ValueControl label="Volume" value={song.sound.gain ?? 0} min={-24} max={6} step={0.5} def={-6} format={db} onChange={(v) => setBass(song.id, (_, s) => void (s.sound.gain = v), 'bassvolume')} />
          </div>
        </section>
        <Ideas song={song} roots={roots} />
        <Accident song={song} onChanged={onChanged} />
        <Duck song={song} />
      </div>
    </section>
  )
}

/** Which bass is open, and its menu. */
function Title({ song }: { song: Song }) {
  const songs = useStore((s) => s.project.songs)
  const [menu, setMenu] = useState(false)
  const [naming, setNaming] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const list = songs.filter((s) => s.bass)
  const run = (fn: () => void) => () => {
    setMenu(false)
    fn()
  }
  async function remove() {
    if (await confirm(`Delete ${song.name}? Its clips in the playlist go too.`, 'Delete', true)) useStore.getState().removeSong(song.id)
  }
  return (
    <>
      <span className="swatch" style={{ background: song.color }} aria-hidden />
      {naming ? (
        <NameField
          value={song.name}
          label="Bass name"
          onSave={(v) => setBass(song.id, (_, s) => void (s.name = v))}
          onDone={() => setNaming(false)}
        />
      ) : list.length > 1 ? (
        <Dropdown label="Bass" value={song.id} onChange={(e) => openBass(e.target.value)}>
          {list.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Dropdown>
      ) : (
        <b>{song.name}</b>
      )}
      <Button ref={button} look="quiet" size="small" chosen={menu} aria-expanded={menu} aria-haspopup="menu" aria-label="Bass menu" title="Bass menu" onClick={() => setMenu(!menu)}>
        ···
      </Button>
      {menu && (
        <Menu at={button} label="Bass" onClose={() => setMenu(false)}>
          <MenuItem onClick={run(() => void startBass())}>New bass</MenuItem>
          <MenuItem onClick={run(() => setNaming(true))}>Rename</MenuItem>
          <MenuLine />
          <MenuItem danger onClick={run(() => void remove())}>
            Delete bass
          </MenuItem>
        </Menu>
      )}
    </>
  )
}
