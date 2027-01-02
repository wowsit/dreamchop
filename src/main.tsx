import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import { restore, startAutosave } from './project/persist'
import { startDrumSync } from './project/drums'
import { startLayouts } from './ui/layouts'
import { startCloud } from './cloud/sync'
import { isolate } from './platform/isolate'
import './audio/automation'

void isolate()
restore().finally(() => {
  startAutosave()
  startDrumSync()
  startLayouts()
  void startCloud()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
