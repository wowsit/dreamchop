import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_OPTIONS, PAD_KEYS, useStore, type Options as Opts } from '../store'
import { storage } from '../platform/storage'
import { STATIC_HOST, isHtml, service } from '../platform/hosting'
import { ACTIONS, SHORTCUT_GROUPS, keysOf } from '../ui/actions'
import { Dialog } from '../ui/Dialog'
import { Button, ConfirmButton, Segmented, Toggle } from '../ui/parts'
import './Settings.css'

/**
 * Settings: one page with categories, a search field and the keyboard shortcuts.
 * Every change is applied and saved (localStorage) right away.
 */

type Row = { id: string; label: string; desc: string; keywords?: string; control: () => ReactNode }
type Category = { id: string; label: string; rows: Row[] }

type Status = 'checking' | 'on' | 'off'
function useService(url: string, open: boolean): Status {
  const [s, setS] = useState<Status>('checking')
  useEffect(() => {
    if (!open) return
    setS('checking')
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), 4000)
    fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } })
      .then((r) => setS(r.status < 500 && !isHtml(r) ? 'on' : 'off'))
      .catch(() => setS('off'))
      .finally(() => clearTimeout(t))
    return () => ctl.abort()
  }, [url, open])
  return s
}

function ServiceStatus({ status, command }: { status: Status; command: string }) {
  if (status === 'checking') return <span className="status muted">Checking…</span>
  if (status === 'on') return <span className="status ok">Running</span>
  return (
    <span className="status-off">
      <span className="status bad">Not running</span>
      <code title="Run this in a terminal in the DreamChop folder">{command}</code>
    </span>
  )
}

/** The keys of every action, from the central list (ui/actions.ts). */
function Shortcuts({ layout }: { layout: Opts['layout'] }) {
  const padKeys = layout === 'numpad' ? '1 – 9' : [0, 4, 8, 12].map((i) => PAD_KEYS.slice(i, i + 4).join('')).join(' · ').toUpperCase()
  const row = (keys: string[], label: string) => (
    <div key={keys.join() + label} className="sc-row">
      <dt>
        {keys.map((k, i) => (
          <span key={k}>
            {i > 0 && <span className="muted"> / </span>}
            <kbd>{k}</kbd>
          </span>
        ))}
      </dt>
      <dd>{label}</dd>
    </div>
  )
  return (
    <div className="shortcuts">
      {SHORTCUT_GROUPS.map((g) => (
        <section key={g.title}>
          <h3>{g.title}</h3>
          <dl>
            {g.ids.map((id) => row(id === 'pads.play' ? [padKeys] : keysOf(id), ACTIONS[id].label))}
            {g.mouse?.map(([k, label]) => row([k], label))}
          </dl>
        </section>
      ))}
    </div>
  )
}

export function Settings() {
  const options = useStore((s) => s.options)
  const setOption = useStore((s) => s.setOption)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'settings' | 'keys'>('settings')
  const [query, setQuery] = useState('')
  const [active, setActive] = useState('pads')
  const [saved, setSaved] = useState(0)
  const [storageUse, setStorageUse] = useState<string | null>(null)
  const body = useRef<HTMLDivElement>(null)
  // A static host (GitHub Pages) has neither service: don't ask, and hide the Connections category.
  const cobalt = useService(service('cobalt/'), open && !STATIC_HOST)
  const stems = useService(service('stems/'), open && !STATIC_HOST)

  const change = (patch: Partial<Opts>) => {
    setOption(patch)
    setSaved(Date.now())
  }
  useEffect(() => {
    if (!saved) return
    const t = setTimeout(() => setSaved(0), 1600)
    return () => clearTimeout(t)
  }, [saved])

  useEffect(() => {
    if (!open) return
    navigator.storage
      ?.estimate?.()
      .then((e) => setStorageUse(`${Math.round((e.usage ?? 0) / 1048576)} MB`))
      .catch(() => setStorageUse(null))
  }, [open])

  const categories: Category[] = useMemo(
    () => [
      {
        id: 'pads',
        label: 'Pads & chopping',
        rows: [
          {
            id: 'layout',
            label: 'Pad layout',
            desc: options.layout === 'numpad' ? 'Nine pads on keys 1–9, laid out like a numpad.' : 'Sixteen pads on 1234 / QWER / ASDF / ZXCV.',
            keywords: 'numpad grid keys 16 9',
            control: () => (
              <Segmented
                label="Pad layout"
                value={options.layout}
                options={[
                  { v: 'numpad', label: 'Numpad 3×3' },
                  { v: 'grid', label: '16 pads' },
                ]}
                onChange={(v) => change({ layout: v })}
              />
            ),
          },
          {
            id: 'chop',
            label: 'Choosing parts',
            desc: options.chopStyle === 'pick' ? 'Press an empty pad, then pick its part in the big song view.' : 'Pick one section, then cut it into pieces.',
            keywords: 'chop cut section pick',
            control: () => (
              <Segmented
                label="Choosing parts"
                value={options.chopStyle}
                options={[
                  { v: 'pick', label: 'Pick per pad' },
                  { v: 'cuts', label: 'Cut a section' },
                ]}
                onChange={(v) => change({ chopStyle: v })}
              />
            ),
          },
          {
            id: 'snap',
            label: 'Snap cuts to sounds',
            desc: 'Cuts jump to the start of the nearest sound, so they start cleanly.',
            keywords: 'transient onset',
            control: () => <Toggle label="Snap cuts to sounds" on={options.snap} onChange={(v) => change({ snap: v })} />,
          },
        ],
      },
      {
        id: 'playlist',
        label: 'Playlist',
        rows: [
          {
            id: 'grid',
            label: 'Snap',
            desc: 'Where clips land when you move or resize them.',
            keywords: 'grid beat bar quantize',
            control: () => (
              <Segmented
                label="Snap"
                value={options.grid}
                options={[
                  { v: 0, label: 'Bar' },
                  { v: 1, label: 'Beat' },
                  { v: 0.5, label: '½' },
                  { v: 0.25, label: '¼' },
                  { v: -1, label: 'Off' },
                ]}
                onChange={(v) => change({ grid: v })}
              />
            ),
          },
          {
            id: 'follow',
            label: 'Follow the playhead',
            desc: 'Scroll along while the playlist plays.',
            keywords: 'scroll auto',
            control: () => <Toggle label="Follow the playhead" on={options.follow} onChange={(v) => change({ follow: v })} />,
          },
        ],
      },
      {
        id: 'sound',
        label: 'Sound & mixing',
        rows: [
          {
            id: 'advanced',
            label: 'Advanced tools',
            desc: 'Show the mixer, automation, extra effects, stem export and chop helpers.',
            keywords: 'mixer automation eq compressor sidechain pro',
            control: () => <Toggle label="Advanced tools" on={options.advanced} onChange={(v) => change({ advanced: v })} />,
          },
          {
            id: 'controls',
            label: 'Controls',
            desc: 'Values are set with round knobs or with sliders.',
            keywords: 'knob slider range dial control',
            control: () => (
              <Segmented
                label="Controls"
                value={options.controls ?? 'knobs'}
                options={[
                  { v: 'knobs', label: 'Knobs' },
                  { v: 'sliders', label: 'Sliders' },
                ]}
                onChange={(v) => change({ controls: v })}
              />
            ),
          },
          {
            id: 'overdrive',
            label: 'Overdrive mode',
            desc: 'Every value goes far past its normal range, for extreme sounds. The output limiter keeps it from getting dangerously loud.',
            keywords: 'extreme beyond limit max slider range overdrive',
            control: () => <Toggle label="Overdrive mode" on={options.overdrive} onChange={(v) => change({ overdrive: v })} />,
          },
          {
            id: 'mp3',
            label: 'MP3 quality',
            desc: 'Higher sounds better, lower makes smaller files.',
            keywords: 'export bitrate kbps file size',
            control: () => (
              <Segmented
                label="MP3 quality"
                value={options.mp3Kbps}
                options={[
                  { v: 320, label: 'Best' },
                  { v: 192, label: 'Good' },
                  { v: 128, label: 'Small' },
                ]}
                onChange={(v) => change({ mp3Kbps: v })}
              />
            ),
          },
        ],
      },
      {
        id: 'connections',
        label: 'Connections',
        rows: STATIC_HOST ? [] : [
          {
            id: 'cobalt',
            label: 'Song links',
            desc: 'Loads songs from YouTube and SoundCloud links. Files you drop in always work.',
            keywords: 'cobalt youtube soundcloud download docker',
            control: () => <ServiceStatus status={cobalt} command="docker compose -f cobalt/docker-compose.yml up -d" />,
          },
          {
            id: 'stems',
            label: 'Stem splitter',
            desc: 'Splits a song into drums, bass, vocals and the rest.',
            keywords: 'demucs stems separation vocals docker',
            control: () => <ServiceStatus status={stems} command="docker compose -f stems/docker-compose.yml up -d" />,
          },
        ],
      },
      {
        id: 'data',
        label: 'Your data',
        rows: [
          {
            id: 'storage',
            label: 'Saved in this browser',
            desc: 'Your project and songs are saved here automatically.',
            keywords: 'storage space disk',
            control: () => <span className="mono">{storageUse ?? '—'}</span>,
          },
          {
            id: 'reset',
            label: 'Reset settings',
            desc: 'Put every setting back to how it started. Your project stays.',
            keywords: 'defaults restore',
            control: () => <ConfirmButton label="Reset…" confirmLabel="Reset settings" onConfirm={() => change(DEFAULT_OPTIONS)} />,
          },
          {
            id: 'delete',
            label: 'Delete project',
            desc: 'Removes every song, pad and clip. This cannot be undone.',
            keywords: 'clear wipe remove start over',
            control: () => (
              <ConfirmButton
                label="Delete…"
                confirmLabel="Delete everything"
                onConfirm={async () => {
                  await storage.clearAll()
                  location.reload()
                }}
              />
            ),
          },
        ],
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [options, cobalt, stems, storageUse],
  )

  const q = query.trim().toLowerCase()
  const shown = categories
    .map((c) => ({ ...c, rows: q ? c.rows.filter((r) => `${c.label} ${r.label} ${r.desc} ${r.keywords ?? ''}`.toLowerCase().includes(q)) : c.rows }))
    .filter((c) => c.rows.length)

  const jump = (id: string) => {
    setActive(id)
    body.current?.querySelector(`#set-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <>
      <Button look="quiet" size="large" onClick={() => setOpen(true)} aria-haspopup="dialog">
        Settings
      </Button>
      {open && (
        <Dialog
          label="Settings"
          title={view === 'keys' ? 'Shortcuts' : 'Settings'}
          className="settings"
          onClose={() => setOpen(false)}
          tools={
            <>
              <span className={`saved ${saved ? 'show' : ''}`} aria-live="polite">
                {saved ? 'Saved' : ''}
              </span>
              <Button icon="keyboard" chosen={view === 'keys'} onClick={() => setView(view === 'keys' ? 'settings' : 'keys')}>
                Shortcuts
              </Button>
            </>
          }
        >
            {view === 'keys' ? (
              <div className="set-body single">
                <Shortcuts layout={options.layout} />
              </div>
            ) : (
              <div className="set-main">
                <nav className="set-nav" aria-label="Setting categories">
                  <input className="set-search" type="search" placeholder="Search settings" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus aria-label="Search settings" />
                  {shown.map((c) => (
                    <button key={c.id} className={active === c.id ? 'chosen' : ''} onClick={() => jump(c.id)}>
                      {c.label}
                    </button>
                  ))}
                </nav>
                <div className="set-body" ref={body}>
                  {!shown.length && <p className="muted">No setting matches “{query}”.</p>}
                  {shown.map((c) => (
                    <section key={c.id} id={`set-${c.id}`} className="set-cat">
                      <h3>{c.label}</h3>
                      {c.rows.map((r) => (
                        <div key={r.id} className="set-row" title={r.desc}>
                          <div className="set-text">
                            <span className="set-label">{r.label}</span>
                          </div>
                          <div className="set-control">{r.control()}</div>
                        </div>
                      ))}
                    </section>
                  ))}
                </div>
              </div>
            )}
        </Dialog>
      )}
    </>
  )
}
