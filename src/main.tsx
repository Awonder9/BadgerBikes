import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { currentLang, loadMessages } from './i18n/useT'

const render = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )

// The rider's language before the first render: English is built in (at once); another language is a small chunk of its
// own, fetched alongside the first station request (App's module code has already sent it). If it can't load, English.
void loadMessages(currentLang()).then(render, render)
