import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_OPTIONS, PAD_KEYS, useStore, type Options as Opts } from '../store'
import { storage } from '../platform/storage'
import { STATIC_HOST, isHtml, service } from '../platform/hosting'
import './Settings.css'

/**
 * Settings: one page with categories, a search field and the keyboard shortcuts.
 * Every change is applied and saved (localStorage) right away.
 */

type Row = { id: string; label: string; desc: string; keywords?: string; control: () => ReactNode }
type Category = { id: string; label: string; rows: Row[] }

function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented small" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.v)} role="radio" aria-checked={value === o.v} className={value === o.v ? 'on' : ''} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)}>
      <span />
    </button>
  )
}

/** Two-step button for destructive actions. */
function Confirm({ label, confirmLabel, onConfirm }: { label: string; confirmLabel: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false)
  if (!asking)
    return (
      <button className="btn small danger-outline" onClick={() => setAsking(true)}>
        {label}
      </button>
    )
  return (
    <span className="confirm-row">
      <button
        className="btn small danger"
        autoFocus
        onClick={() => {
          onConfirm()
          setAsking(false)
        }}
      >
        {confirmLabel}
      </button>
      <button className="btn small" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </span>
  )
}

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

function Shortcuts({ layout }: { layout: Opts['layout'] }) {
  const padKeys =
    layout === 'numpad'
      ? '1 – 9'
      : [0, 4, 8, 12].map((i) => PAD_KEYS.slice(i, i + 4).join('')).join(' · ').toUpperCase()
  const groups: { title: string; items: [string[], string][] }[] = [
    {
      title: 'Everywhere',
      items: [
        [['Space'], 'Play / stop the playlist'],
        [['Shift R'], 'Record a pattern / stop'],
        [['Right-click hit'], 'Remove a hit in the pattern grid'],
        [['Ctrl Z'], 'Undo'],
        [['Ctrl Shift Z', 'Ctrl Y'], 'Redo'],
        [['Alt ←', 'Alt →'], 'Previous / next song'],
        [['Esc'], 'Close or deselect'],
      ],
    },
    {
      title: 'Pads',
      items: [
        [[padKeys], 'Play a pad'],
        [['Drag a pad'], 'Put it in the playlist'],
      ],
    },
    {
      title: 'Playlist',
      items: [
        [['Ctrl B'], 'Duplicate selected clips'],
        [['Ctrl C', 'Ctrl V'], 'Copy / paste at the playhead'],
        [['Ctrl A'], 'Select all clips'],
        [['Delete'], 'Delete selected clips'],
        [['Alt T'], 'Add a marker at the playhead'],
        [['Double-click clip'], "Edit the clip's sound"],
        [['Right-click'], 'Clip menu'],
        [['Middle-click clip'], 'Delete it'],
        [['Alt + drag clip'], 'Clip volume'],
        [['Ctrl + click'], 'Add to the selection'],
      ],
    },
    {
      title: 'Mouse',
      items: [
        [['Wheel'], 'Zoom'],
        [['Shift + wheel'], 'Scroll sideways'],
        [['Ctrl + wheel'], 'Scroll up / down in the playlist'],
        [['Middle-drag'], 'Move around'],
        [['Double-click slider'], 'Reset it'],
      ],
    },
  ]
  return (
    <div className="shortcuts">
      {groups.map((g) => (
        <section key={g.title}>
          <h3>{g.title}</h3>
          <dl>
            {g.items.map(([keys, v]) => (
              <div key={keys.join() + v} className="sc-row">
                <dt>
                  {keys.map((k, i) => (
                    <span key={k}>
                      {i > 0 && <span className="muted"> / </span>}
                      <kbd>{k}</kbd>
                    </span>
                  ))}
                </dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}

export function Options() {
  const options = useStore((s) => s.options)
  const setOption = useStore((s) => s.setOption)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<'settings' | 'keys'>('settings')
  const [query, setQuery] = useState('')
  const [active, setActive] = useState('pads')
  const [saved, setSaved] = useState(0)
  const [storageUse, setStorageUse] = useState<string | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)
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
    if (!open) {
      if (wasOpen.current) opener.current?.focus({ preventScroll: true })
      wasOpen.current = false
      return
    }
    wasOpen.current = true
    navigator.storage
      ?.estimate?.()
      .then((e) => setStorageUse(`${Math.round((e.usage ?? 0) / 1048576)} MB`))
      .catch(() => setStorageUse(null))
    const key = (e: KeyboardEvent) => {
      // While settings are open, the app's own shortcuts are paused.
      e.stopPropagation()
      if (e.key === 'Escape') setOpen(false)
      // Keep Tab inside the dialog.
      if (e.key === 'Tab' && dialog.current) {
        const f = [...dialog.current.querySelectorAll<HTMLElement>('button, input, select')].filter((x) => !x.hasAttribute('disabled'))
        if (!f.length) return
        if (e.shiftKey && document.activeElement === f[0]) {
          e.preventDefault()
          f[f.length - 1].focus()
        } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
          e.preventDefault()
          f[0].focus()
        }
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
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
            label: 'Snap clips to',
            desc: 'Where clips land when you move or resize them.',
            keywords: 'grid beat bar quantize',
            control: () => (
              <Segmented
                label="Snap clips to"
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
            desc: 'Every slider goes far past its normal range, for extreme sounds. The output limiter keeps it from getting dangerously loud.',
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
            control: () => <Confirm label="Reset…" confirmLabel="Reset settings" onConfirm={() => change(DEFAULT_OPTIONS)} />,
          },
          {
            id: 'delete',
            label: 'Delete project',
            desc: 'Removes every song, pad and clip. This cannot be undone.',
            keywords: 'clear wipe remove start over',
            control: () => (
              <Confirm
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
      <button ref={opener} className="btn ghost" onClick={() => setOpen(true)} aria-haspopup="dialog">
        Settings
      </button>
      {open && (
        <div className="settings-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="settings" role="dialog" aria-modal="true" aria-label="Settings" ref={dialog}>
            <header className="set-head">
              <h2>{view === 'keys' ? 'Keyboard shortcuts' : 'Settings'}</h2>
              <span className={`saved ${saved ? 'show' : ''}`} aria-live="polite">
                {saved ? 'Saved' : ''}
              </span>
              <div className="spacer" />
              <button className={`btn small ${view === 'keys' ? 'chosen' : ''}`} onClick={() => setView(view === 'keys' ? 'settings' : 'keys')} aria-pressed={view === 'keys'}>
                <KeyIcon /> {view === 'keys' ? 'Back to settings' : 'Shortcuts'}
              </button>
              <button className="icon-btn set-close" onClick={() => setOpen(false)} aria-label="Close settings" title="Close (Esc)">
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
                </svg>
              </button>
            </header>
            {view === 'keys' ? (
              <div className="set-body single">
                <Shortcuts layout={options.layout} />
              </div>
            ) : (
              <div className="set-main">
                <nav className="set-nav" aria-label="Setting categories">
                  <input className="set-search" type="search" placeholder="Search settings" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus aria-label="Search settings" />
                  {shown.map((c) => (
                    <button key={c.id} className={active === c.id ? 'on' : ''} onClick={() => jump(c.id)}>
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
          </div>
        </div>
      )}
    </>
  )
}

function KeyIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6">
      <rect x="1.5" y="4" width="13" height="8" rx="1.5" />
      <path d="M4 7h1M7 7h1M10 7h1M5 9.5h6" strokeLinecap="round" />
    </svg>
  )
}
