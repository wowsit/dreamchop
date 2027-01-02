import { useEffect, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { useKeys, type Handlers } from './keys'
import { Button, CloseLight } from './parts'

const FOCUS = 'button, input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * The one dialog: a backdrop, Esc or a click beside it closes it (not with `stay`), Tab stays inside, and the app's
 * own keys rest while it is open. Without a title it draws no header: Chop and the pad chooser
 * use it that way and keep their own look (`className`, `backdrop`).
 */
export function Dialog({ label, title, tools, onClose, children, className = '', backdrop = '', keys, undo, stay, focus = true }: {
  label: string
  title?: ReactNode
  tools?: ReactNode
  onClose: () => void
  children: ReactNode
  className?: string
  backdrop?: string
  /** What its own keys do (from ui/actions.ts). */
  keys?: Handlers
  /** Undo and redo keep working. */
  undo?: boolean
  /** A click beside it doesn't close it: for editors, where a slip of the mouse would throw work away. */
  stay?: boolean
  /** Put the focus into the dialog when it opens. */
  focus?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  useKeys('dialog', { 'app.close': () => onClose(), ...keys }, { modal: undo ? 'undo' : true })
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const el = box.current
    if (focus && el && !el.contains(before)) el.focus({ preventScroll: true })
    return () => {
      if (before?.isConnected) before.focus?.({ preventScroll: true })
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const tab = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab' || !box.current) return
    const f = [...box.current.querySelectorAll<HTMLElement>(FOCUS)].filter((x) => !(x as HTMLButtonElement).disabled && x.offsetParent !== null)
    if (!f.length) return
    const at = document.activeElement
    const last = f[f.length - 1]
    if (e.shiftKey ? at === f[0] || at === box.current : at === last) {
      e.preventDefault()
      ;(e.shiftKey ? last : f[0]).focus()
    }
  }
  return (
    <div className={`backdrop ${backdrop}`} onPointerDown={(e) => !stay && e.target === e.currentTarget && onClose()}>
      <div className={title ? `dialog ${className}` : className} role="dialog" aria-modal="true" aria-label={label} ref={box} tabIndex={-1} onKeyDown={tab}>
        {title && (
          <header className="dd-head dialog-head">
            <CloseLight onClick={onClose} title="Close (Esc)" />
            <h2>{title}</h2>
            <span className="dd-space" />
            {tools}
          </header>
        )}
        {children}
      </div>
    </div>
  )
}

type Ask = { title: string; yes: string; danger?: boolean; name?: string; options?: string[]; done: (v: string | null) => void }
const useAsk = create<{ ask: Ask | null }>(() => ({ ask: null }))
const open = (a: Omit<Ask, 'done'>) =>
  new Promise<string | null>((resolve) => {
    useAsk.getState().ask?.done(null)
    useAsk.setState({ ask: { ...a, done: (v) => (useAsk.setState({ ask: null }), resolve(v)) } })
  })
/** Ask before doing something: true when the person says yes. */
export const confirm = async (title: string, yes: string, danger = false) => (await open({ title, yes, danger })) !== null
/** Ask for a name: null when cancelled. */
export const askName = (title: string, yes: string, name = '') => open({ title, yes, name })
/** Ask to pick one from a list: null when cancelled. */
export const askWhich = (title: string, yes: string, options: string[], danger = false) => open({ title, yes, options, danger, name: options[options.length - 1] })

/** Draws the question asked with confirm(), askName() or askWhich(). Once, in App. */
export function AskHost() {
  const ask = useAsk((s) => s.ask)
  return ask && <AskBox key={ask.title + ask.name} ask={ask} />
}
function AskBox({ ask }: { ask: Ask }) {
  const [v, setV] = useState(ask.name ?? '')
  const field = ask.name !== undefined
  return (
    <Dialog label={ask.title} title={ask.title} onClose={() => ask.done(null)} className="ask" backdrop="top" focus={false}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!field) ask.done('yes')
          else if (v.trim()) ask.done(v.trim())
        }}
      >
        {ask.options ? (
          <select className="dropdown" value={v} onChange={(e) => setV(e.target.value)} aria-label="Name" autoFocus>
            {ask.options.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        ) : (
          field && <input className="field" value={v} onChange={(e) => setV(e.target.value)} aria-label="Name" autoFocus onFocus={(e) => e.currentTarget.select()} />
        )}
        <div className="ask-row">
          <Button onClick={() => ask.done(null)}>Cancel</Button>
          <Button type="submit" look={ask.danger ? 'danger' : 'main'} className={ask.danger ? 'sure' : ''} autoFocus={!field}>
            {ask.yes}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
