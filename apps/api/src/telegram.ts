import {
  activateAntibotPause,
  formatIntervalLabel,
  setCrawlIntervalFromTelegram,
} from './crawl-schedule.js'
import type { Store } from './store-interface.js'
import type { AppEnv } from './env.js'
import type { N8nFailureBody } from './n8n.js'
import { resolveN8nIntegration } from './n8n.js'
import { runAutocorrect } from './autocorrect.js'
import type { CrawlTarget } from './types.js'

const APPROVE_TEXT = /^(sim|s|yes|y|ok|pode|pode corrigir|corrige|corrigir|autocorrigir)$/i

type TelegramUpdate = {
  callback_query?: {
    id: string
    data?: string
    message?: { chat: { id: number } }
    from?: { id: number }
  }
  message?: {
    chat: { id: number }
    text?: string
  }
}

async function tgApi(token: string, method: string, body: Record<string, unknown>) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = (await res.json()) as { ok: boolean; description?: string }
  if (!data.ok) throw new Error(data.description ?? `Telegram ${method} falhou`)
  return data
}

const INTERVAL_OPTIONS = [
  { minutes: 5, label: '5 min' },
  { minutes: 15, label: '15 min' },
  { minutes: 30, label: '30 min' },
  { minutes: 60, label: '1 h' },
  { minutes: 120, label: '2 h' },
  { minutes: -1, label: 'Pausar 24h' },
] as const

export async function sendTelegramAntibotAlert(
  store: Store,
  env: AppEnv,
  target: Pick<CrawlTarget, 'id' | 'name' | 'url'>,
  status: number,
  blockedUrl: string
): Promise<{ sent: boolean; error?: string }> {
  const schedule = await store.getCrawlSchedule()
  const now = Date.now()
  if (schedule.lastAntibotAlertAt) {
    const last = Date.parse(schedule.lastAntibotAlertAt)
    if (!Number.isNaN(last) && now - last < 30 * 60 * 1000) {
      return { sent: false, error: 'alerta_recente' }
    }
  }

  await activateAntibotPause(store)
  await store.setCrawlSchedule({ lastAntibotAlertAt: new Date().toISOString() })

  const token = env.TELEGRAM_BOT_TOKEN
  if (!token) return { sent: false, error: 'telegram_token_nao_configurado' }

  const integration = await resolveN8nIntegration(store, env)
  const chatId = integration.conversationContactId.trim()
  if (!chatId) return { sent: false, error: 'telegram_chat_id_nao_configurado' }

  const text = [
    '🛑 *Bloqueio anti-bot detectado*',
    '',
    `*Target:* ${target.name}`,
    `*HTTP:* ${status}`,
    `*URL:* ${blockedUrl}`,
    '',
    'O crawler foi *pausado* para não insistir no site.',
    'Escolha o intervalo entre as próximas execuções:',
  ].join('\n')

  const keyboard = []
  for (let i = 0; i < INTERVAL_OPTIONS.length; i += 2) {
    const row = INTERVAL_OPTIONS.slice(i, i + 2).map((opt) => ({
      text: opt.label,
      callback_data: opt.minutes < 0 ? 'iv:pause' : `iv:${opt.minutes}`,
    }))
    keyboard.push(row)
  }

  try {
    await tgApi(token, 'sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: keyboard },
    })
    return { sent: true }
  } catch (e) {
    return { sent: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export async function sendTelegramFailureAlert(
  store: Store,
  env: AppEnv,
  body: N8nFailureBody
): Promise<{ sent: boolean; error?: string }> {
  const token = env.TELEGRAM_BOT_TOKEN
  if (!token) return { sent: false, error: 'telegram_token_nao_configurado' }

  const integration = await resolveN8nIntegration(store, env)
  const chatId = integration.conversationContactId.trim()
  if (!chatId) return { sent: false, error: 'telegram_chat_id_nao_configurado' }

  const pendingId = crypto.randomUUID()
  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()

  await store.createTelegramPending({
    id: pendingId,
    chat_id: chatId,
    target_id: body.targetId,
    failure_id: body.failureId,
    target_name: body.targetName,
    error_message: body.errorMessage,
    created_at: new Date().toISOString(),
    expires_at: expiresAt,
    status: 'waiting',
  })

  const text = [
    '🚨 *Falha no crawler*',
    '',
    `*Target:* ${body.targetName}`,
    `*Erro:* ${body.errorMessage}`,
    `*URL:* ${body.url}`,
    '',
    'Deseja que a IA corrija os seletores?',
    '_Responda SIM ou use o botão abaixo._',
  ].join('\n')

  try {
    await tgApi(token, 'sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Pode corrigir', callback_data: `ac:${body.targetId}:${body.failureId}` },
            { text: '❌ Não', callback_data: `no:${body.failureId}` },
          ],
        ],
      },
    })
    return { sent: true }
  } catch (e) {
    return { sent: false, error: e instanceof Error ? e.message : String(e) }
  }
}

async function answerCallback(token: string, callbackQueryId: string, text: string) {
  await tgApi(token, 'answerCallbackQuery', { callback_query_id: callbackQueryId, text })
}

export async function handleTelegramWebhook(
  store: Store,
  env: AppEnv,
  update: TelegramUpdate,
  aiBinding?: Ai
) {
  const token = env.TELEGRAM_BOT_TOKEN
  if (!token) return { handled: false, error: 'telegram_token_nao_configurado' }

  if (update.callback_query) {
    const { id, data, message } = update.callback_query
    const chatId = String(message?.chat.id ?? '')
    if (!data || !chatId) return { handled: false }

    if (data.startsWith('no:')) {
      await answerCallback(token, id, 'Ok, correção cancelada.')
      return { handled: true, action: 'dismissed' }
    }

    if (data.startsWith('iv:')) {
      const raw = data.slice(3)
      const minutes = raw === 'pause' ? -1 : Number(raw)
      if (!Number.isFinite(minutes)) {
        await answerCallback(token, id, 'Intervalo inválido.')
        return { handled: true, action: 'interval_invalid' }
      }

      const schedule = await setCrawlIntervalFromTelegram(store, minutes)
      const label = minutes < 0 ? 'pausado por 24h' : formatIntervalLabel(minutes)
      await answerCallback(token, id, `Intervalo: ${label}`)
      await tgApi(token, 'sendMessage', {
        chat_id: chatId,
        text: [
          '✅ *Agendamento atualizado*',
          '',
          minutes < 0
            ? 'Crawler pausado por 24 horas. Toque em um intervalo quando quiser retomar.'
            : `Próximas execuções a cada *${label}* (quando o cron da Cloudflare disparar).`,
          '',
          `Intervalo atual: *${formatIntervalLabel(schedule.intervalMinutes)}*`,
        ].join('\n'),
        parse_mode: 'Markdown',
      })
      return { handled: true, action: 'interval_set', schedule }
    }

    if (data.startsWith('ac:')) {
      const [, targetId, failureId] = data.split(':')
      await answerCallback(token, id, 'Corrigindo com IA…')
      const result = await runAutocorrect(store, env, targetId, { failureId }, aiBinding)

      if (!result.ok) {
        const msg =
          result.error === 'rate_limit_global' || result.error === 'rate_limit_target'
            ? `⏳ Limite de requisições atingido. Tente em ~1h.`
            : `❌ Não foi possível corrigir: ${result.error}`
        await tgApi(token, 'sendMessage', { chat_id: chatId, text: msg })
        return { handled: true, action: 'autocorrect_failed', result }
      }

      const fields = result.target.fields.map((f) => `• ${f.name}: \`${f.selector}\``).join('\n')
      await tgApi(token, 'sendMessage', {
        chat_id: chatId,
        text: [`✅ *Correção aplicada*`, '', `*Motivo:* ${result.reason}`, '', '*Novos seletores:*', fields].join('\n'),
        parse_mode: 'Markdown',
      })
      await store.resolveTelegramPending(chatId, targetId, failureId)
      return { handled: true, action: 'autocorrect_ok', result }
    }
  }

  const text = update.message?.text?.trim()
  const chatId = update.message?.chat.id
  if (!text || !chatId) return { handled: false }

  if (!APPROVE_TEXT.test(text)) return { handled: false, action: 'ignored_text' }

  const pending = await store.getLatestTelegramPending(String(chatId))
  if (!pending) {
    await tgApi(token, 'sendMessage', {
      chat_id: chatId,
      text: 'Não há falha pendente para corrigir neste chat.',
    })
    return { handled: true, action: 'no_pending' }
  }

  const result = await runAutocorrect(
    store,
    env,
    pending.target_id,
    { failureId: pending.failure_id },
    aiBinding
  )

  if (!result.ok) {
    const msg =
      result.error === 'rate_limit_global' || result.error === 'rate_limit_target'
        ? '⏳ Limite de requisições atingido. Aguarde antes de tentar de novo.'
        : `❌ Erro: ${result.error}`
    await tgApi(token, 'sendMessage', { chat_id: chatId, text: msg })
    return { handled: true, action: 'autocorrect_failed', result }
  }

  await tgApi(token, 'sendMessage', {
    chat_id: chatId,
    text: `✅ Corrigido: ${result.target.name}\n${result.reason}`,
  })
  await store.resolveTelegramPending(String(chatId), pending.target_id, pending.failure_id)
  return { handled: true, action: 'autocorrect_ok', result }
}
