import { z } from 'zod'
import type { Store } from './store-interface.js'
import type { AppEnv } from './env.js'
import type { CrawlField, CrawlTarget } from './types.js'
import { consumeRateLimit, peekRateLimit } from './rate-limit.js'

export const autocorrectRequestSchema = z.object({
  failureId: z.string().optional(),
})

const FIX_SYSTEM = `Você corrige seletores CSS para crawlers Cheerio.
Responda APENAS JSON válido, sem markdown:
{"reason":"explicação curta","fields":[{"name":"campo","selector":"css","attribute":"text","fallbacks":["alt"]}]}
Mantenha os mesmos name dos campos. Seletores simples e estáveis. 1-2 fallbacks por campo.`

type FixMessage = { role: string; content: string }

async function callOpenAI(apiKey: string, messages: FixMessage[]) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: 'gpt-4o-mini', messages, temperature: 0.2, max_tokens: 1200 }),
  })
  if (!res.ok) throw new Error(`OpenAI ${res.status}`)
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  return data.choices?.[0]?.message?.content?.trim() ?? ''
}

async function callWorkersAI(ai: Ai, messages: FixMessage[]) {
  const result = await ai.run('@cf/meta/llama-3.1-8b-instruct', { messages })
  if (typeof result === 'string') return result
  return (result as { response?: string }).response?.trim() ?? ''
}

function parseFixJson(raw: string): { reason: string; fields: CrawlField[] } {
  const content = raw.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim()
  const parsed = JSON.parse(content) as { reason?: string; fields?: CrawlField[] }
  if (!Array.isArray(parsed.fields) || !parsed.fields.length) {
    throw new Error('IA não retornou fields válidos')
  }
  return { reason: parsed.reason ?? 'Correção automática', fields: parsed.fields }
}

export async function getAutocorrectLimits(store: Store) {
  const cfg = await store.getRateLimitConfig()
  return cfg
}

export async function getAutocorrectStatus(store: Store, targetId: string) {
  const cfg = await store.getRateLimitConfig()
  const [perTarget, global] = await Promise.all([
    peekRateLimit(store, `autocorrect:target:${targetId}`, cfg.perTargetPerHour),
    peekRateLimit(store, 'autocorrect:global', cfg.globalPerHour),
  ])
  return { perTarget, global, allowed: perTarget.allowed && global.allowed }
}

export async function runAutocorrect(
  store: Store,
  env: AppEnv,
  targetId: string,
  body: z.infer<typeof autocorrectRequestSchema>,
  aiBinding?: Ai
) {
  const cfg = await store.getRateLimitConfig()

  const globalLimit = await consumeRateLimit(store, 'autocorrect:global', cfg.globalPerHour)
  if (!globalLimit.allowed) {
    return { ok: false as const, error: 'rate_limit_global', rateLimit: globalLimit }
  }

  const targetLimit = await consumeRateLimit(store, `autocorrect:target:${targetId}`, cfg.perTargetPerHour)
  if (!targetLimit.allowed) {
    return { ok: false as const, error: 'rate_limit_target', rateLimit: targetLimit }
  }

  const target = await store.getTarget(targetId)
  if (!target) return { ok: false as const, error: 'target_not_found' }

  const failures = await store.getFailures(30)
  const failure = body.failureId
    ? failures.find((f) => f.id === body.failureId && f.target_id === targetId)
    : failures.find((f) => f.target_id === targetId)

  if (!failure) return { ok: false as const, error: 'failure_not_found' }

  const userPrompt = [
    `Target: ${target.name} (${target.id})`,
    `URL: ${target.url}`,
    `Erro: ${failure.error_message}`,
    `Seletor que falhou: ${failure.selector ?? 'n/d'}`,
    `Campos atuais: ${JSON.stringify(target.fields)}`,
    `HTML (trecho): ${(failure.html_snippet ?? '').slice(0, 12000)}`,
  ].join('\n')

  const messages: FixMessage[] = [
    { role: 'system', content: FIX_SYSTEM },
    { role: 'user', content: userPrompt },
  ]

  let rawFix = ''
  let mode: 'openai' | 'workers-ai' = 'workers-ai'

  if (env.OPENAI_API_KEY) {
    try {
      rawFix = await callOpenAI(env.OPENAI_API_KEY, messages)
      mode = 'openai'
    } catch {
      /* fallback workers ai */
    }
  }

  if (!rawFix && aiBinding) {
    rawFix = await callWorkersAI(aiBinding, messages)
    mode = 'workers-ai'
  }

  if (!rawFix) {
    return { ok: false as const, error: 'ai_unavailable' }
  }

  let parsed: { reason: string; fields: CrawlField[] }
  try {
    parsed = parseFixJson(rawFix)
  } catch (e) {
    return {
      ok: false as const,
      error: 'ai_invalid_json',
      detail: e instanceof Error ? e.message : String(e),
      raw: rawFix.slice(0, 500),
    }
  }

  const updated = await store.upsertTarget({
    ...target,
    fields: parsed.fields,
  } satisfies CrawlTarget)

  return {
    ok: true as const,
    mode,
    reason: parsed.reason,
    target: updated,
    failureId: failure.id,
    rateLimit: { perTarget: targetLimit, global: globalLimit },
  }
}
