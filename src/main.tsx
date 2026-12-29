import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import { restore, startAutosave } from './project/persist'
import { startDrumSync } from './project/drums'
import './audio/automation'

restore().finally(() => {
  startAutosave()
  startDrumSync()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
