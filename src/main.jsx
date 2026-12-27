import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

// Para pausar o site, troque false por true e publique novamente.
const SITE_PAUSADO = false
const screen = SITE_PAUSADO
  ? import('./components/PauseScreen.jsx')
  : import('./App.jsx')

screen.then(({ default: Screen }) => {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <Screen />
    </StrictMode>,
  )
})
