import { useEffect, useState } from 'react'
import { ClerkProvider } from '@clerk/react'
import App from './App.jsx'
import AuthGate from './components/AuthGate.jsx'
import { loadSite } from './services/site'

// A missing public key must never silently bypass authentication.
const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY

// The public reader asks the API whether the archive is open to readers. While it is
// not, readers sign in exactly as before; editing is only in the /admin/ area.
export default function PublicSite() {
  const [site, setSite] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    loadSite({ signal: controller.signal }).then(setSite).catch(() => {})
    return () => controller.abort()
  }, [])
  if (!site) return <main className="auth-panel" role="status">Opening the archive…</main>
  if (site.public_read) return <App />
  return publishableKey ? <ClerkProvider publishableKey={publishableKey}>
    <AuthGate><App /></AuthGate>
  </ClerkProvider> : <main><h1>Authentication setup required</h1><p>Set VITE_CLERK_PUBLISHABLE_KEY in frontend/.env and restart Vite.</p></main>
}
