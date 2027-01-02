import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store'
import { licenseHint, type Found, type FoundFile, type Kind, type Site } from '../platform/finder'
import { MAX_ADD, addFile, addKit, addLink, back, chooseKind, chooseSite, find, openFound, sites, useFind } from '../project/find'
import { PlayIcon, StopIcon } from '../ui/icons'
import { Button, Dropdown, Segmented } from '../ui/parts'
import './Finder.css'

const SITE_NAME: Record<Site, { label: string; title: string }> = {
  archive: { label: 'Free music', title: 'Music that may be sampled, from the Internet Archive' },
  youtube: { label: 'YouTube', title: 'Search YouTube' },
  soundcloud: { label: 'SoundCloud', title: 'Search SoundCloud' },
}
const IDEAS: Record<Kind, string[]> = {
  songs: ['Soul', 'Jazz', 'Funk', 'Piano', 'Bossa nova', 'Ambient'],
  drums: ['808', '909', 'Acoustic', 'Breaks', 'Percussion', 'Vinyl'],
}
/** Sounds longer than this are loops: they can also be added as a song (a kit cuts them). */
const LOOP = 6

const clock = (s?: number) => (s === undefined ? '' : s < 10 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`)

/** Plays one sound of the list at a time. */
function useListen() {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const stop = () => {
    audio.current?.pause()
    audio.current = null
    setPlaying(null)
  }
  useEffect(() => () => audio.current?.pause(), [])
  const toggle = (url: string) => {
    const again = playing === url
    stop()
    if (again) return
    const a = new Audio()
    a.crossOrigin = 'anonymous'
    a.src = url
    audio.current = a
    setPlaying(url)
    const over = () => audio.current === a && stop()
    a.onended = over
    a.play().catch(() => {
      if (audio.current !== a) return
      stop()
      useStore.getState().fail("This sound can't be played. Try another one.")
    })
  }
  return { playing, toggle, stop }
}

/** Search for songs and drum packs, listen, and add them. */
export function Finder() {
  const { kind, site, text, found, open, files, loading, job } = useFind()
  const busy = useStore((s) => !!s.busy)
  const [typed, setTyped] = useState(text)
  useEffect(() => setTyped(text), [text, kind])
  const { playing, toggle, stop } = useListen()
  useEffect(stop, [open, found, job?.url]) // eslint-disable-line react-hooks/exhaustive-deps
  const off = busy || !!job
  const choices = sites(kind)

  return (
    <section className="finder" aria-label="Find songs and drums">
      <div className="finder-bar">
        <Segmented<Kind>
          label="What to find"
          value={kind}
          options={[
            { v: 'songs', label: 'Songs' },
            { v: 'drums', label: 'Drums', title: 'Drum packs' },
          ]}
          onChange={chooseKind}
        />
        {choices.length > 1 && (
          <Dropdown label="Where to search" title={SITE_NAME[site].title} value={site} onChange={(e) => chooseSite(e.target.value as Site)}>
            {choices.map((v) => (
              <option key={v} value={v}>
                {SITE_NAME[v].label}
              </option>
            ))}
          </Dropdown>
        )}
      </div>
      {open ? (
        <Opened key={open.url} from={open} files={files} kind={kind} off={off} playing={playing} toggle={toggle} />
      ) : (
        <>
          <form
            className="finder-form"
            onSubmit={(e) => {
              e.preventDefault()
              find(typed)
            }}
          >
            <input className="field" type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={kind === 'songs' ? 'Search songs' : 'Search drum packs'} aria-label={kind === 'songs' ? 'Search songs' : 'Search drum packs'} />
            <Button type="submit">Search</Button>
          </form>
          <div className="finder-ideas">
            {IDEAS[kind].map((w) => (
              <button type="button" key={w} className={`ks-chip ${text === w ? 'chosen' : ''}`} aria-pressed={text === w} onClick={() => find(text === w ? '' : w)}>
                {w}
              </button>
            ))}
          </div>
          {loading && <p className="finder-note" role="status">Searching…</p>}
          {!loading && found?.length === 0 && <p className="finder-note" role="status">Nothing found</p>}
          {!loading && !!found?.length && (
            <ul className="finder-list">
              {found.map((f) => (
                <li key={f.url} className="finder-row">
                  {f.id ? (
                    <button type="button" className="finder-main" title={`${f.title}: see its sounds`} onClick={() => openFound(f)}>
                      <Names found={f} />
                    </button>
                  ) : (
                    <a className="finder-main" href={f.url} target="_blank" rel="noreferrer" title="Listen on its page">
                      <Names found={f} />
                    </a>
                  )}
                  {f.license && <License name={f.license} />}
                  {f.length !== undefined && <span className="finder-len">{clock(f.length)}</span>}
                  {!f.id && <Add url={f.url} off={off} label="Add" title="Add this song" onClick={() => addLink(f)} />}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

const Names = ({ found }: { found: Found }) => (
  <>
    <span className="finder-title">{found.title}</span>
    {found.by && <span className="finder-by">{found.by}</span>}
  </>
)
const License = ({ name }: { name: string }) => (
  <span className="finder-license" title={licenseHint(name)}>
    {name}
  </span>
)

/** Adds something. While it loads: how far it is, and Stop. */
function Add({ url, off, label, title, onClick }: { url: string; off: boolean; label: string; title: string; onClick: () => void }) {
  const job = useFind((s) => (s.job?.url === url ? s.job : null))
  if (!job)
    return (
      <Button size="small" disabled={off} title={title} onClick={onClick}>
        {label}
      </Button>
    )
  return (
    <>
      <span className="finder-len" role="status">{job.done === null ? 'Loading…' : `${Math.floor(job.done * 100)}%`}</span>
      {job.stop && (
        <Button size="small" onClick={job.stop}>
          Stop
        </Button>
      )}
      <span className={`stem-bar ${job.done === null ? 'waiting' : ''}`} style={{ '--done': job.done ?? 1 } as React.CSSProperties} />
    </>
  )
}

/** One result of the Archive: its songs, or the sounds of a drum pack. */
function Opened({ from, files, kind, off, playing, toggle }: { from: Found; files: FoundFile[] | null; kind: Kind; off: boolean; playing: string | null; toggle: (url: string) => void }) {
  const [q, setQ] = useState('')
  const [group, setGroup] = useState('')
  const groups = [...new Set((files ?? []).flatMap((f) => f.group ?? []))]
  const shown = (files ?? []).filter((f) => (!group || f.group === group) && f.name.toLowerCase().includes(q.trim().toLowerCase()))
  const zip = shown.length > 0 && shown.every((f) => f.zip)
  const n = Math.min(shown.length, MAX_ADD)
  return (
    <>
      <div className="finder-head">
        <Button size="small" look="quiet" onClick={back} title="Back to the results">
          ‹ Back
        </Button>
        <a className="finder-main" href={from.url} target="_blank" rel="noreferrer" title="Open its page">
          <Names found={from} />
        </a>
        {from.license && <License name={from.license} />}
        {kind === 'drums' && n > 0 && !zip && (
          <Add url={from.url} off={off} label={`Add ${n} ${n === 1 ? 'sound' : 'sounds'}`} title={shown.length > n ? `Makes a drum kit of the first ${n} sounds shown` : 'Makes a drum kit of the sounds shown'} onClick={() => addKit(shown, from)} />
        )}
      </div>
      {files && files.length > 12 && (
        <div className="finder-form">
          {groups.length > 1 && (
            <Dropdown label="Folder" value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">All folders</option>
              {groups.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </Dropdown>
          )}
          <input className="field" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search in it" aria-label="Search in it" />
        </div>
      )}
      {!files && <p className="finder-note" role="status">Loading…</p>}
      {files && !shown.length && <p className="finder-note" role="status">{files.length ? 'Nothing found' : 'No sounds in it that can be opened here'}</p>}
      <ul className="finder-list">
        {shown.slice(0, 300).map((f) => (
          <li key={f.path} className="finder-row">
            {f.listen && (
              <Button size="small" look="quiet" on={playing === f.listen} className="finder-play" title={playing === f.listen ? 'Stop' : 'Listen'} aria-label={`${playing === f.listen ? 'Stop' : 'Listen to'} ${f.name}`} onClick={() => toggle(f.listen)}>
                {playing === f.listen ? <StopIcon size={10} /> : <PlayIcon size={10} />}
              </Button>
            )}
            <span className="finder-main" title={f.path}>
              <span className="finder-title">{f.name}</span>
              {f.group && groups.length > 1 && <span className="finder-by">{f.group}</span>}
            </span>
            <span className="finder-len">{f.zip ? `${Math.ceil(f.size / 1e6)} MB` : clock(f.length)}</span>
            {f.zip ? (
              <Add url={from.url} off={off} label="Add" title="Makes a drum kit of this pack" onClick={() => addKit([f], from)} />
            ) : (
              (kind === 'songs' || (f.length ?? 0) > LOOP) && <Add url={f.url} off={off} label="Add" title="Add this as a song" onClick={() => addFile(f, from)} />
            )}
          </li>
        ))}
      </ul>
    </>
  )
}
