import { useEffect, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import Layout from './Layout'
import { clearAdminKey, getAdminKey, setOnUnauthorized, validateCurrentSession } from './api'
import { useChatSession } from './hooks/useChatSession'
import LoginGate from './pages/LoginGate'
import OverviewPage from './pages/OverviewPage'
import TargetsPage from './pages/TargetsPage'
import ResultsPage from './pages/ResultsPage'
import FailuresPage from './pages/FailuresPage'
import SettingsPage from './pages/SettingsPage'
import ChartsPage from './pages/ChartsPage'
import ChatPage from './pages/ChatPage'

function ChatRoute() {
  const { active } = useChatSession()
  if (!active) return <Navigate to="/" replace />
  return <ChatPage />
}

export default function App() {
  const [authed, setAuthed] = useState(false)
  const [checking, setChecking] = useState(true)

  const logout = () => {
    clearAdminKey()
    setAuthed(false)
  }

  useEffect(() => {
    setOnUnauthorized(logout)
    return () => setOnUnauthorized(null)
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const key = getAdminKey()
      if (!key) {
        if (!cancelled) {
          setAuthed(false)
          setChecking(false)
        }
        return
      }
      try {
        const valid = await validateCurrentSession()
        if (!cancelled) {
          if (!valid) clearAdminKey()
          setAuthed(valid)
        }
      } catch {
        if (!cancelled) {
          clearAdminKey()
          setAuthed(false)
        }
      } finally {
        if (!cancelled) setChecking(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  if (checking) {
    return (
      <div className="login-wrap">
        <p className="muted">Verificando sessão…</p>
      </div>
    )
  }

  if (!authed) {
    return (
      <Routes>
        <Route path="/login" element={<LoginGate onLogin={() => setAuthed(true)} />} />
        <Route path="*" element={<LoginGate onLogin={() => setAuthed(true)} />} />
      </Routes>
    )
  }

  return (
    <Routes>
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route element={<Layout onLogout={logout} />}>
        <Route index element={<OverviewPage />} />
        <Route path="targets" element={<TargetsPage />} />
        <Route path="results" element={<ResultsPage />} />
        <Route path="failures" element={<FailuresPage />} />
        <Route path="charts" element={<ChartsPage />} />
        <Route path="chat" element={<ChatRoute />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
