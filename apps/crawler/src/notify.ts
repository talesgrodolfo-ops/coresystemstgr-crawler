type SuccessPayload = {
  runId: string
  targetId: string
  targetName: string
  url: string
  durationMs: number
  items: { pageUrl: string; name: string; value: string }[]
}

type FailurePayload = {
  failureId: string
  targetId: string
  targetName: string
  url: string
  errorMessage: string
  selector?: string
  htmlSnippet?: string
}

function headers(): HeadersInit {
  const h: HeadersInit = { 'Content-Type': 'application/json' }
  const key = process.env.ADMIN_KEY ?? process.env.API_KEY
  if (key) h['x-api-key'] = key
  return h
}

export async function notifyApiSuccess(payload: SuccessPayload) {
  const apiUrl = process.env.API_URL ?? 'http://localhost:4000'
  const res = await fetch(`${apiUrl}/api/crawls/success`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error(`API success falhou: ${res.status}`)
}

export async function notifyApiFailure(payload: FailurePayload) {
  const apiUrl = process.env.API_URL ?? 'http://localhost:4000'
  const res = await fetch(`${apiUrl}/api/crawls/failure`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(payload),
  })
  const data = (await res.json().catch(() => ({}))) as {
    n8n?: { sent: boolean; status?: number; error?: string }
    telegram?: { sent: boolean; error?: string }
  }
  if (!res.ok) throw new Error(`API failure falhou: ${res.status}`)
  if (data.n8n?.sent) {
    console.log(`  → N8N webhook enviado (HTTP ${data.n8n.status ?? 'ok'})`)
  } else if (data.n8n) {
    console.warn(`  ⚠ N8N webhook não enviado: ${data.n8n.error ?? 'desconhecido'}`)
  }
  if (data.telegram?.sent) {
    console.log(`  → Telegram: mensagem de aprovação enviada`)
  } else if (data.telegram?.error && data.telegram.error !== 'telegram_token_nao_configurado') {
    console.warn(`  ⚠ Telegram: ${data.telegram.error}`)
  }
}

/** Legado: preferir webhook via API (Settings → N8N). */
export async function notifyN8nFailure(payload: FailurePayload & { html: string }) {
  const webhook = process.env.N8N_FAILURE_WEBHOOK
  if (!webhook) return
  const contactId = (process.env.N8N_CONVERSATION_CONTACT_ID ?? '').trim()

  await fetch(webhook, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      event: 'crawler.failure',
      timestamp: new Date().toISOString(),
      failureId: payload.failureId,
      targetId: payload.targetId,
      targetName: payload.targetName,
      url: payload.url,
      errorMessage: payload.errorMessage,
      selector: payload.selector ?? null,
      htmlPreview: payload.html.slice(0, 8000),
      conversationContactId: contactId || null,
      conversationId: contactId || null,
      contactId: contactId || null,
      promptSuggestion: [
        `O crawler "${payload.targetName}" falhou.`,
        `Erro: ${payload.errorMessage}`,
        `URL: ${payload.url}`,
        contactId ? `Contato/conversa: ${contactId}` : '',
        `Use PUT /api/agent/targets/${payload.targetId} com novo seletor.`,
      ]
        .filter(Boolean)
        .join('\n'),
    }),
  })
}
