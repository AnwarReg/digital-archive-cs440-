import { useEffect, useState } from 'react'
import { SignIn, UserButton, useAuth } from '@clerk/react'
import { request, setTokenGetter } from '../services/api'
import { HomeText } from './HomeContent'
import './auth.css'

export default function AuthGate({ children }) {
  const { isLoaded, isSignedIn, getToken, sessionId } = useAuth()
  const [access, setAccess] = useState(null)
  const [attempt, setAttempt] = useState(0)

  // A successful Clerk login is not archive permission: ask our backend first.
  useEffect(() => {
    if (!isLoaded || !isSignedIn) return
    const controller = new AbortController()
    setTokenGetter(getToken)
    request('/auth/me', { signal: controller.signal })
      .then(() => setAccess({ sessionId, allowed: true }))
      .catch(error => {
        if (!controller.signal.aborted) setAccess({ sessionId, error })
      })
    return () => { controller.abort(); setTokenGetter(async () => null) }
  }, [isLoaded, isSignedIn, getToken, sessionId, attempt])

  // Unmount all archive consumers on sign-out or session change.
  if (!isLoaded) return <main className="auth-panel" role="status">Loading sign-in…</main>
  if (!isSignedIn) return <main className="auth-panel"><h1>Digital Archive</h1><p>Sign in using your approved email address.</p><SignIn routing="hash" /></main>
  const current = access?.sessionId === sessionId ? access : null
  if (!current?.allowed) return <main className="auth-panel">
    <UserButton />
    <h1>Digital Archive</h1>
    {current?.error ? <><p role="alert">{current.error.message}</p><button onClick={() => { setAccess(null); setAttempt(attempt + 1) }}>Try again</button></> : <p role="status">Checking archive access…</p>}
  </main>
  // The signed-in bar is the archive's top chrome, per the SRS figures.
  return <><div className="auth-account"><span className="auth-wordmark"><HomeText k="site_tagline" /></span><UserButton /></div>{children}</>
}
