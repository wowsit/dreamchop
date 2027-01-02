import { useEffect, useState } from 'react'
import { cloud, signIn, type Listed } from '../cloud/account'
import { adopt, connect, deleteAccount, isOthers, leaveAccount, openFromAccount, removeProject, rename, save, startNew, useCloud } from '../cloud/sync'
import { stopPlaylist } from '../audio/transport'
import { saveNow } from '../project/persist'
import { useStore } from '../store'
import { Dialog, askName, askWhich, confirm } from '../ui/Dialog'
import { Button, ConfirmButton } from '../ui/parts'
import './Account.css'

const KEEP = 'Keep this project in this browser'
const REMOVE = 'Remove it from this browser'
const STATE = { idle: '', saving: 'Saving…', saved: 'Saved', failed: 'Not saved yet' }
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** The account: sign in to have your projects everywhere. The app works the same without one. */
export function Account() {
  const user = useCloud((s) => s.user)
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button look="quiet" size="large" onClick={() => setOpen(true)} aria-haspopup="dialog" title={user ? 'Everything saved in your account' : 'Save your projects to an account, to have them on every device'}>
        {user ? 'My projects' : 'Sign in'}
      </Button>
      {open && (user ? <Projects onClose={() => setOpen(false)} /> : <SignIn onClose={() => setOpen(false)} />)}
    </>
  )
}

function SignIn({ onClose }: { onClose: () => void }) {
  const [going, setGoing] = useState(false)
  async function go() {
    setGoing(true)
    try {
      await saveNow() // signing in leaves the page
      await connect()
      await signIn()
    } catch {
      setGoing(false)
      useStore.getState().fail("Signing in didn't work. Please try again.")
    }
  }
  return (
    <Dialog label="Sign in" title="Sign in" onClose={onClose} className="ask" backdrop="top" focus={false}>
      <div className="acc-signin">
        {/* Said openly, because songs leave the computer from here on. */}
        <p>Your projects and their songs are then saved to your account. Other users can't open them.</p>
        <div className="ask-row">
          <Button onClick={onClose}>Go on without</Button>
          <Button look="main" onClick={go} disabled={going} autoFocus>
            {going ? 'One moment…' : 'Continue with Google'}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

function Projects({ onClose }: { onClose: () => void }) {
  const sync = useCloud()
  const { user, link, state } = sync
  const [list, setList] = useState<Listed[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const others = isOthers(sync)
  const hasSongs = useStore((s) => s.project.songs.length > 0)

  const read = () => cloud.list().then(setList, (e) => setProblem((e as Error).message))
  useEffect(() => void read(), [link?.id, link?.rev]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Do one thing, and say what went wrong here. Closes the window afterwards if `close`. */
  async function run(job: () => Promise<unknown>, close = false) {
    setBusy(true)
    setProblem('')
    try {
      await job()
      if (close) return onClose()
      await read()
    } catch (e) {
      setProblem((e as Error).message)
    }
    setBusy(false)
  }
  /** Opening something else would lose a project that isn't yours to save. */
  const mayReplace = async () => !others || !hasSongs || (await confirm('The open project is not in your account. Replace it?', 'Replace', true))
  const replace = async (job: () => Promise<unknown>) => {
    if (!(await mayReplace())) return
    stopPlaylist()
    await run(job, true)
  }

  async function out() {
    const pick = hasSongs && !others ? await askWhich('Sign out', 'Sign out', [REMOVE, KEEP]) : KEEP
    if (pick) await run(() => leaveAccount(pick === KEEP), true)
  }

  return (
    <Dialog
      label="My projects"
      title="My projects"
      onClose={onClose}
      className="account"
      tools={
        <>
          {!others && (
            <span className="acc-state" aria-live="polite">
              {STATE[state]}
            </span>
          )}
          {state === 'failed' && !others && <Button onClick={() => void save()}>Try again</Button>}
          <Button look="main" disabled={busy} onClick={() => replace(startNew)}>
            New project
          </Button>
        </>
      }
    >
      <div className="acc-list">
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        {others && hasSongs && (
          <div className="acc-row">
            <span className="acc-name">The open project is not in your account</span>
            <Button disabled={busy} onClick={() => run(adopt)}>
              Save to my account
            </Button>
          </div>
        )}
        {!list && !problem && <p className="muted">Loading…</p>}
        {list && !list.length && <p className="muted">Nothing here yet</p>}
        {list?.map((p) => {
          const here = !others && p.id === link?.id
          return (
            <div key={p.id} className="acc-row">
              <span className="acc-name" title={p.name}>
                {p.name}
              </span>
              <span className="muted">{date(p.updated_at)}</span>
              <Button size="small" chosen={here} disabled={busy || here} onClick={() => replace(() => openFromAccount(p.id))}>
                {here ? 'Open now' : 'Open'}
              </Button>
              <Button
                size="small"
                disabled={busy}
                onClick={async () => {
                  const name = await askName('Rename project', 'Rename', p.name)
                  if (name) await run(() => rename(p.id, name.slice(0, 200)))
                }}
              >
                Rename
              </Button>
              <Button
                size="small"
                look="danger"
                icon="trash"
                title={`Delete ${p.name}`}
                disabled={busy}
                onClick={async () => {
                  if (!(await confirm(`Delete “${p.name}” for good?`, 'Delete', true))) return
                  if (here) stopPlaylist()
                  await run(() => removeProject(p.id))
                }}
              />
            </div>
          )
        })}
      </div>
      <footer className="acc-foot">
        <span className="acc-name muted">{user?.email}</span>
        <ConfirmButton label="Delete account…" confirmLabel="Delete account and all projects" onConfirm={() => void run(deleteAccount, true)} />
        <Button size="small" disabled={busy} onClick={out}>
          Sign out
        </Button>
      </footer>
    </Dialog>
  )
}
