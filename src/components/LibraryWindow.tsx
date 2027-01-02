import { useState } from 'react'
import { recall, remember } from '../project/remember'
import { Segmented } from '../ui/parts'
import { Finder } from './Finder'
import { KitSounds } from './KitSounds'
import { Library } from './Library'

type Tab = 'yours' | 'find'

/** The Library: what is in this project, and a search for more songs and drum packs. */
export function LibraryWindow() {
  const [tab, setTab] = useState<Tab>(() => recall<Tab>('dreamchop.libTab', 'yours'))
  return (
    <div className="library-win">
      <div className="lib-tabs">
        <Segmented<Tab>
          label="Library"
          value={tab}
          options={[
            { v: 'yours', label: 'Yours', title: 'The songs and drum kits in this project' },
            { v: 'find', label: 'Find', title: 'Search for songs and drum packs to sample' },
          ]}
          onChange={(v) => {
            setTab(v)
            remember('dreamchop.libTab', v)
          }}
        />
      </div>
      {tab === 'find' ? (
        <Finder />
      ) : (
        <>
          <Library />
          <KitSounds />
        </>
      )}
    </div>
  )
}
