import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { ClerkProvider } from '@clerk/react'
import AuthGate from './components/AuthGate.jsx'

// This explicit local-only switch must be paired with the backend's
// LOCAL_AUTH_BYPASS flag; authentication remains required by default.
const localAuthBypass = import.meta.env.VITE_LOCAL_AUTH_BYPASS === 'true'
const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {localAuthBypass ? <App /> : publishableKey ? <ClerkProvider publishableKey={publishableKey}>
      <AuthGate><App /></AuthGate>
    </ClerkProvider> : <main><h1>Authentication setup required</h1><p>Set VITE_CLERK_PUBLISHABLE_KEY in frontend/.env and restart Vite.</p></main>}
  </StrictMode>,
)
