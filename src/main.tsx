import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './model/schema/register'
import './export/canvasRasterizer'
import './state/browserFiles'
import { restoreAutosave, startAutosave } from './state/persist'
import { useStore } from './state/store'
import './styles.css'

restoreAutosave().then((r) => {
  if (r && Object.keys(r.project.items).length) { useStore.getState().load(r.project, r.fileName, null, true); useStore.getState().setView('welcome') }
  startAutosave()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
