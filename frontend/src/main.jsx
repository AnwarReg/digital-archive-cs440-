import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { ClerkProvider } from '@clerk/react'
import AuthGate from './components/AuthGate.jsx'

// A missing public key must never silently bypass authentication.
const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {publishableKey ? <ClerkProvider publishableKey={publishableKey}>
      <AuthGate><App /></AuthGate>
    </ClerkProvider> : <main><h1>Authentication setup required</h1><p>Set VITE_CLERK_PUBLISHABLE_KEY in frontend/.env and restart Vite.</p></main>}
  </StrictMode>,
)
