import { useState } from 'react'
import { checkAdminKey, setAdminKey } from '../api'

export default function LoginGate({ onLogin }: { onLogin: () => void }) {
  const [key, setKey] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const loginUrl = typeof window !== 'undefined' ? `${window.location.origin}/login` : '/login'

  const submit = async () => {
    const trimmed = key.trim()
    if (!trimmed || loading) return
    setError('')
    setLoading(true)
    try {
      const result = await checkAdminKey(trimmed)
      if (!result.ok) {
        setError(result.error)
        return
      }
      setAdminKey(trimmed)
      onLogin()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao entrar')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        <img src="/favicon.png" alt="Core System TGR" className="brand-logo" width={40} height={40} />
        <p className="eyebrow">coresystemstgr.com</p>
        <h2>Entrar no painel</h2>
        <p className="muted">
          Informe a <strong>ADMIN_KEY</strong> do servidor. O assistente IA fica disponível por 1h30 após o login.
        </p>
        <p className="small muted">
          URL de acesso: <code className="mono">{loginUrl}</code>
        </p>
        {error && <div className="alert">{error}</div>}
        <input
          className="input"
          type="password"
          placeholder="Chave admin (ADMIN_KEY)"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          disabled={loading}
        />
        <button className="btn" onClick={submit} disabled={!key.trim() || loading}>
          {loading ? 'Validando…' : 'Acessar'}
        </button>
      </div>
    </div>
  )
}
