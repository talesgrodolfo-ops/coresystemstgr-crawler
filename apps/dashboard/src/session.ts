const SESSION_KEY = 'cst_chat_session_expires_at'
export const CHAT_SESSION_MS = 90 * 60 * 1000 // 1h30

export function startChatSession() {
  localStorage.setItem(SESSION_KEY, String(Date.now() + CHAT_SESSION_MS))
}

export function getChatSessionExpiresAt(): number {
  return Number(localStorage.getItem(SESSION_KEY) ?? 0)
}

export function getChatSessionRemainingMs(): number {
  return Math.max(0, getChatSessionExpiresAt() - Date.now())
}

export function isChatSessionExpired(): boolean {
  const exp = getChatSessionExpiresAt()
  return exp > 0 && Date.now() >= exp
}

export function isChatSessionActive(): boolean {
  return getChatSessionRemainingMs() > 0
}

/** Sessão nunca iniciada (login antigo antes do recurso existir). */
export function isChatSessionMissing(): boolean {
  return getChatSessionExpiresAt() === 0
}

/** Inicia sessão se o usuário já estava logado sem timestamp. */
export function ensureChatSession() {
  if (isChatSessionMissing()) startChatSession()
}

export function clearChatSession() {
  localStorage.removeItem(SESSION_KEY)
}

export function formatSessionRemaining(ms: number): string {
  const totalSec = Math.ceil(ms / 1000)
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}h ${m}min`
  if (m > 0) return `${m}min ${s}s`
  return `${s}s`
}
