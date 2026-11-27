import type { ApiTokenMeta, CrawlFailure, CrawlItem, CrawlRun, CrawlTarget } from './types'
import { clearChatSession, startChatSession } from './session'

const PRODUCTION_API = 'https://api.coresystemstgr.com'

function resolveApiUrl(): string {
  const fromEnv = import.meta.env.VITE_API_URL?.trim()
  if (fromEnv) return fromEnv
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    if (host === 'monitor.coresystemstgr.com' || host.endsWith('.pages.dev')) {
      return PRODUCTION_API
    }
  }
  return ''
}

const API_URL = resolveApiUrl()

export class AuthError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AuthError'
  }
}

let onUnauthorized: (() => void) | null = null

export function setOnUnauthorized(handler: (() => void) | null) {
  onUnauthorized = handler
}

export function getApiUrl() {
  return API_URL
}

export function getAdminKey() {
  return localStorage.getItem('cst_admin_key') ?? import.meta.env.VITE_ADMIN_KEY ?? ''
}

export function setAdminKey(key: string) {
  localStorage.setItem('cst_admin_key', key)
  startChatSession()
}

export function clearAdminKey() {
  localStorage.removeItem('cst_admin_key')
  clearChatSession()
}

function headers(): HeadersInit {
  const key = getAdminKey()
  return {
    'Content-Type': 'application/json',
    ...(key ? { 'x-admin-key': key } : {}),
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (!API_URL) {
    throw new Error('API não configurada. Defina VITE_API_URL no build do Pages.')
  }
  const res = await fetch(`${API_URL}${path}`, { ...init, headers: { ...headers(), ...init?.headers } })
  const text = await res.text()
  if (!res.ok) {
    let msg = `Erro ${res.status}`
    try {
      const err = JSON.parse(text) as { error?: string }
      if (err.error) msg = err.error
    } catch { /* corpo não é JSON */ }
    if (res.status === 401) {
      onUnauthorized?.()
      throw new AuthError(msg)
    }
    throw new Error(msg)
  }
  if (text.trimStart().startsWith('<')) {
    throw new Error('A API retornou HTML em vez de JSON. Verifique VITE_API_URL no Cloudflare Pages.')
  }
  return JSON.parse(text) as T
}

/** Valida ADMIN_KEY contra a API (sem salvar no storage). */
export async function checkAdminKey(key: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!key.trim()) return { ok: false, error: 'Informe a chave de administrador.' }
  if (!API_URL) return { ok: false, error: 'API não configurada no dashboard.' }
  const res = await fetch(`${API_URL}/api/admin/stats`, {
    headers: { 'Content-Type': 'application/json', 'x-admin-key': key.trim() },
  })
  if (res.status === 401) return { ok: false, error: 'Chave inválida ou não autorizada.' }
  if (!res.ok) return { ok: false, error: `Não foi possível validar (HTTP ${res.status}).` }
  return { ok: true }
}

export async function validateCurrentSession(): Promise<boolean> {
  const key = getAdminKey()
  if (!key) return false
  const result = await checkAdminKey(key)
  return result.ok
}

export const api = {
  stats: () =>
    request<{ totals: Record<string, number>; last7Days: { day: string; runs: number; successes: number }[] }>(
      '/api/admin/stats'
    ),
  targets: () => request<{ targets: CrawlTarget[] }>('/api/admin/targets'),
  getTarget: (id: string) => request<{ target: CrawlTarget }>(`/api/admin/targets/${id}`),
  saveTarget: (target: Partial<CrawlTarget> & { name: string; url: string; fields: CrawlTarget['fields'] }) =>
    request<{ target: CrawlTarget }>(
      target.id ? `/api/admin/targets/${target.id}` : '/api/admin/targets',
      { method: target.id ? 'PUT' : 'POST', body: JSON.stringify(target) }
    ),
  deleteTarget: (id: string) => request<{ ok: boolean }>(`/api/admin/targets/${id}`, { method: 'DELETE' }),
  crawls: (targetId?: string) =>
    request<{ runs: CrawlRun[] }>(`/api/admin/crawls?limit=50${targetId ? `&targetId=${targetId}` : ''}`),
  items: (runId: string) => request<{ items: CrawlItem[] }>(`/api/admin/crawls/${runId}/items`),
  failures: () => request<{ failures: CrawlFailure[] }>('/api/admin/failures?limit=50'),
  tokens: () => request<{ tokens: ApiTokenMeta[] }>('/api/admin/tokens'),
  createToken: (name: string, scopes: string[]) =>
    request<{ token: string; meta: ApiTokenMeta; warning: string }>('/api/admin/tokens', {
      method: 'POST',
      body: JSON.stringify({ name, scopes }),
    }),
  revokeToken: (id: string) => request<{ ok: boolean }>(`/api/admin/tokens/${id}`, { method: 'DELETE' }),
  agentDocs: () => request<Record<string, unknown>>('/api/admin/agent-docs'),
  chat: (message: string, history: { role: 'user' | 'assistant'; content: string }[]) =>
    request<{ reply: string; mode: string; context_summary: { failures: number; targets: number } }>(
      '/api/admin/chat',
      { method: 'POST', body: JSON.stringify({ message, history }) }
    ),
  n8nIntegration: () =>
    request<{ integration: { webhookUrl: string; conversationContactId: string } }>('/api/admin/integrations/n8n'),
  saveN8nIntegration: (integration: { webhookUrl: string; conversationContactId: string }) =>
    request<{ integration: { webhookUrl: string; conversationContactId: string } }>('/api/admin/integrations/n8n', {
      method: 'PUT',
      body: JSON.stringify(integration),
    }),
  rateLimitConfig: () =>
    request<{ config: { perTargetPerHour: number; globalPerHour: number } }>('/api/admin/integrations/rate-limit'),
  saveRateLimitConfig: (config: { perTargetPerHour: number; globalPerHour: number }) =>
    request<{ config: { perTargetPerHour: number; globalPerHour: number } }>('/api/admin/integrations/rate-limit', {
      method: 'PUT',
      body: JSON.stringify(config),
    }),
}
