import { useState } from 'react'
import { cleanStem, splitIntoStems } from '../platform/stems'
import type { Clean } from '../stems/clean'
import { useStore, type Song } from '../store'
import { Dialog } from '../ui/Dialog'
import { Button, Segmented } from '../ui/parts'

const CHOICES: { v: Clean; label: string; title: string }[] = [
  { v: 'off', label: 'Off', title: 'Leave the stems as they come out' },
  { v: 'light', label: 'Light', title: 'Takes away quiet leftovers of the other instruments' },
  { v: 'strong', label: 'Strong', title: 'Takes away more leftovers. The sound can get a little thinner' },
]

/** Split a song into stems, or clean a stem: how much of the leftovers goes. */
export function StemDialog({ song, onClose }: { song: Song; onClose: () => void }) {
  const cleaning = !!song.stem
  const [clean, setClean] = useState<Clean>(() => (cleaning ? 'strong' : (useStore.getState().options.stemClean ?? 'light')))
  const title = cleaning ? 'Clean up stem' : 'Split into stems'
  return (
    <Dialog label={title} title={title} onClose={onClose} className="ask" backdrop="top" focus={false}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onClose()
          if (cleaning) return void cleanStem(song.id, clean)
          useStore.getState().setOption({ stemClean: clean })
          void splitIntoStems(song.id, clean)
        }}
      >
        <div className="stem-clean">
          <span>Clean up</span>
          <Segmented label="Clean up" value={clean} options={cleaning ? CHOICES.slice(1) : CHOICES} onChange={setClean} />
        </div>
        <div className="ask-row">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" look="main" autoFocus>
            {cleaning ? 'Clean up' : 'Split'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
