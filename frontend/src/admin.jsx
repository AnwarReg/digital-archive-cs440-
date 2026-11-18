import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './ui-polish.css'
import AdminApp from './AdminApp.jsx'
import { ClerkProvider } from '@clerk/react'
import AuthGate from './components/AuthGate.jsx'

// The editor area always requires an approved editor, whatever the public read setting.
const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {publishableKey ? <ClerkProvider publishableKey={publishableKey}>
      <AuthGate><AdminApp /></AuthGate>
    </ClerkProvider> : <main><h1>Authentication setup required</h1><p>Set VITE_CLERK_PUBLISHABLE_KEY in frontend/.env and restart Vite.</p></main>}
  </StrictMode>,
)
