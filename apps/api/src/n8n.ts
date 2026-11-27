import type { AppEnv } from './env.js'
import type { Store } from './store-interface.js'

export type N8nIntegration = {
  webhookUrl: string
  conversationContactId: string
}

export type N8nFailureBody = {
  failureId: string
  targetId: string
  targetName: string
  url: string
  errorMessage: string
  selector?: string
  htmlSnippet?: string
}

export type N8nWebhookResult = {
  sent: boolean
  status?: number
  error?: string
}

export async function resolveN8nIntegration(store: Store, env: AppEnv): Promise<N8nIntegration> {
  const fromStore = await store.getN8nIntegration()
  return {
    webhookUrl: fromStore.webhookUrl || env.N8N_FAILURE_WEBHOOK || '',
    conversationContactId: fromStore.conversationContactId || env.N8N_CONVERSATION_CONTACT_ID || '',
  }
}

export function buildN8nFailurePayload(body: N8nFailureBody, integration: N8nIntegration) {
  const htmlPreview = body.htmlSnippet?.slice(0, 8000) ?? ''
  const contactId = integration.conversationContactId.trim()

  return {
    event: 'crawler.failure',
    timestamp: new Date().toISOString(),
    failureId: body.failureId,
    targetId: body.targetId,
    targetName: body.targetName,
    url: body.url,
    errorMessage: body.errorMessage,
    selector: body.selector ?? null,
    htmlPreview,
    conversationContactId: contactId || null,
    conversationId: contactId || null,
    contactId: contactId || null,
    promptSuggestion: [
      `O crawler "${body.targetName}" falhou.`,
      `Erro: ${body.errorMessage}`,
      `URL: ${body.url}`,
      contactId ? `Contato/conversa: ${contactId}` : '',
      `Use PUT /api/agent/targets/${body.targetId} com novo seletor.`,
    ]
      .filter(Boolean)
      .join('\n'),
  }
}

export async function sendN8nFailureWebhook(
  store: Store,
  env: AppEnv,
  body: N8nFailureBody
): Promise<N8nWebhookResult> {
  const integration = await resolveN8nIntegration(store, env)
  if (!integration.webhookUrl) {
    return { sent: false, error: 'webhook_url_nao_configurado' }
  }

  const payload = buildN8nFailurePayload(body, integration)

  try {
    const res = await fetch(integration.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      return { sent: false, status: res.status, error: text.slice(0, 300) || `HTTP ${res.status}` }
    }
    return { sent: true, status: res.status }
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function sendN8nAntibotWebhook(
  store: Store,
  env: AppEnv,
  body: {
    targetId: string
    targetName: string
    url: string
    status: number
    errorMessage: string
  }
): Promise<N8nWebhookResult> {
  const integration = await resolveN8nIntegration(store, env)
  if (!integration.webhookUrl) {
    return { sent: false, error: 'webhook_url_nao_configurado' }
  }

  const contactId = integration.conversationContactId.trim()
  const payload = {
    event: 'crawler.antibot',
    timestamp: new Date().toISOString(),
    targetId: body.targetId,
    targetName: body.targetName,
    url: body.url,
    httpStatus: body.status,
    errorMessage: body.errorMessage,
    conversationContactId: contactId || null,
    conversationId: contactId || null,
    contactId: contactId || null,
    intervalOptions: [5, 15, 30, 60, 120],
    promptSuggestion: [
      `Bloqueio anti-bot no crawler "${body.targetName}" (HTTP ${body.status}).`,
      'O crawler foi pausado. Ajuste o intervalo no Telegram ou no painel.',
      `URL: ${body.url}`,
    ].join('\n'),
  }

  try {
    const res = await fetch(integration.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      return { sent: false, status: res.status, error: text.slice(0, 300) || `HTTP ${res.status}` }
    }
    return { sent: true, status: res.status }
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function sendN8nTestWebhook(store: Store, env: AppEnv): Promise<N8nWebhookResult> {
  return sendN8nFailureWebhook(store, env, {
    failureId: `test-${crypto.randomUUID()}`,
    targetId: 'test',
    targetName: 'Teste manual (dashboard)',
    url: 'https://example.com',
    errorMessage: 'Evento de teste do Crawler Hub — pode ignorar.',
    selector: '#teste',
    htmlSnippet: '<html><body><h1>teste</h1></body></html>',
  })
}
