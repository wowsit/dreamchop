import { useEffect, useState } from 'react'
import { stepText, timeLeft, useStemJob } from '../platform/stems'
import { songById, useStore } from '../store'
import { Button } from '../ui/parts'
import './Status.css'

/** At the bottom of the page: what the app is working on, and what went wrong. */
export function Status() {
  const busy = useStore((s) => s.busy)
  const error = useStore((s) => s.error)
  const job = useStemJob((s) => s.job)
  const name = useStore((s) => (job ? songById(s, job.songId)?.name : ''))
  // Between two steps the time left goes on.
  const [, tick] = useState(0)
  useEffect(() => {
    if (!job) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [!job]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!busy && !error && !job) return null
  return (
    <div className="status" role="status">
      {error && (
        <div className="status-box bad">
          <span className="status-text">{error}</span>
          <Button size="small" look="quiet" icon="close" title="Close" onClick={() => useStore.getState().set({ error: null })} />
        </div>
      )}
      {busy && <div className="status-box">{busy}</div>}
      {job && (
        <div className="status-box">
          <span className="status-text">{name}</span>
          <span className="status-step">
            {stepText(job)}
            <span className="muted">{timeLeft(job)}</span>
          </span>
          <Button size="small" onClick={job.stop}>
            Stop
          </Button>
          <span className={`stem-bar ${job.done === null ? 'waiting' : ''}`} style={{ '--done': job.done ?? 1 } as React.CSSProperties} />
        </div>
      )}
    </div>
  )
}
