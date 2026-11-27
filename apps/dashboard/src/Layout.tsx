import { NavLink, Outlet } from 'react-router-dom'
import { useChatSession } from './hooks/useChatSession'
import './App.css'

const links = [
  { to: '/', label: 'Visão geral' },
  { to: '/targets', label: 'Targets' },
  { to: '/results', label: 'Resultados' },
  { to: '/charts', label: 'Gráficos' },
  { to: '/failures', label: 'Falhas' },
  { to: '/chat', label: 'Assistente IA', chatOnly: true },
  { to: '/settings', label: 'SDK / Tokens' },
]

export default function Layout({ onLogout }: { onLogout: () => void }) {
  const { active: chatActive, expired: chatExpired } = useChatSession()
  const navLinks = links.filter((l) => !l.chatOnly || chatActive)

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <img src="/favicon.png" alt="Core System TGR" className="brand-logo" width={36} height={36} />
          <div>
            <p className="eyebrow">coresystemstgr</p>
            <h1>Crawler Hub</h1>
          </div>
        </div>
        <nav>
          {navLinks.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.to === '/'} className={({ isActive }) => (isActive ? 'nav active' : 'nav')}>
              {l.label}
            </NavLink>
          ))}
        </nav>
        <button type="button" className="btn ghost small sidebar-logout" onClick={onLogout}>
          Sair / renovar sessão
        </button>
      </aside>
      <main className="main">
        {chatExpired && (
          <div className="alert chat-session-alert">
            A sessão do <strong>Assistente IA</strong> expirou (1h30). O resto do painel continua normal. Clique em{' '}
            <strong>Sair / renovar sessão</strong> na barra lateral e entre de novo para reativar o chat.
          </div>
        )}
        <Outlet />
      </main>
    </div>
  )
}
