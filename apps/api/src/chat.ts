import { z } from 'zod'
import type { Store } from './store-interface.js'
import type { AppEnv } from './env.js'

export const chatRequestSchema = z.object({
  message: z.string().min(1).max(4000),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(8000) }))
    .max(12)
    .optional(),
})

const SYSTEM = `Você é o assistente do CoreSystemsTGR Crawler Hub.
Ajude o cliente com crawlers: falhas, seletores CSS, targets e execuções.
Use o contexto JSON fornecido. Responda em português, de forma natural e útil.
Se o usuário cumprimentar, responda cordialmente e ofereça ajuda com crawlers.
Quando sugerir seletor CSS, informe campo e seletor exatos.
Não invente dados fora do contexto.`

export async function buildChatContext(store: Store) {
  const [targets, failures, runs] = await Promise.all([
    store.getTargets(),
    store.getFailures(8),
    store.getRuns(10),
  ])

  return {
    targets: targets.map((t) => ({
      id: t.id,
      name: t.name,
      url: t.url,
      enabled: t.enabled,
      crawl_mode: t.crawl_mode,
      fields: t.fields.map((f) => ({ name: f.name, selector: f.selector, fallbacks: f.fallbacks ?? [] })),
    })),
    recent_failures: failures.map((f) => ({
      id: f.id,
      target_id: f.target_id,
      target_name: f.target_name,
      url: f.url,
      error_message: f.error_message,
      selector: f.selector,
      created_at: f.created_at,
      html_preview: f.html_snippet?.slice(0, 2500) ?? null,
    })),
    recent_runs: runs.map((r) => ({
      target_name: r.target_name,
      status: r.status,
      items_count: r.items_count,
      duration_ms: r.duration_ms,
      created_at: r.created_at,
    })),
  }
}

type ChatMessage = { role: string; content: string }

function buildMessages(userMessage: string, history: ChatMessage[], context: unknown): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM },
    { role: 'system', content: `Contexto do sistema (JSON):\n${JSON.stringify(context)}` },
    ...history,
    { role: 'user', content: userMessage },
  ]
}

async function callOpenAI(apiKey: string, messages: ChatMessage[]) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: 'gpt-4o-mini', messages, temperature: 0.4, max_tokens: 1200 }),
  })
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  return data.choices?.[0]?.message?.content?.trim() ?? 'Sem resposta.'
}

async function callWorkersAI(ai: Ai, messages: ChatMessage[]) {
  const result = await ai.run('@cf/meta/llama-3.1-8b-instruct', { messages })
  if (typeof result === 'string') return result
  const obj = result as { response?: string }
  return obj.response?.trim() ?? 'Sem resposta do modelo.'
}

function fallbackReply(message: string, context: Awaited<ReturnType<typeof buildChatContext>>) {
  const lower = message.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  const lastFailure = context.recent_failures[0]
  const lastRun = context.recent_runs[0]

  const greeting = /^(oi|ola|bom dia|boa tarde|boa noite|e ai|hey|hello|hi)\b/.test(lower)
  if (greeting) {
    const status = [
      `Bom dia! Sou o assistente do Crawler Hub.`,
      ``,
      `**Resumo da sua conta:**`,
      `- ${context.targets.length} target(s) cadastrado(s)`,
      `- ${context.recent_runs.length} execução(ões) recente(s)`,
      `- ${context.recent_failures.length} falha(s) registrada(s)`,
      ``,
      lastRun
        ? `Última execução: **${lastRun.target_name}** — ${lastRun.status}, ${lastRun.items_count} itens.`
        : `Ainda não há execuções. Cadastre um target e rode o crawler.`,
      ``,
      `Pergunte sobre erros, seletores ou targets. Para IA completa, configure **OPENAI_API_KEY** no Worker.`,
    ]
    return status.join('\n')
  }

  if (/falh|erro|ultim|quebr|seletor|corrig/.test(lower)) {
    if (!lastFailure) {
      return [
        `No momento **não há falhas** registradas — os crawlers estão OK.`,
        ``,
        `**Targets ativos:**`,
        ...context.targets.map((t) => `- ${t.name}: ${t.url}`),
        ``,
        `Para testar uma falha: use um seletor CSS errado no target e rode \`pnpm crawl\`.`,
      ].join('\n')
    }
    return [
      `**Última falha:** ${lastFailure.target_name}`,
      `**URL:** ${lastFailure.url}`,
      `**Erro:** ${lastFailure.error_message}`,
      lastFailure.selector ? `**Seletor:** \`${lastFailure.selector}\`` : '',
      ``,
      `**Próximo passo:** edite o target em **Targets**, ajuste seletores/fallbacks e rode o crawler de novo.`,
    ]
      .filter(Boolean)
      .join('\n')
  }

  if (/target|crawler|lista|cadastr/.test(lower)) {
    if (!context.targets.length) return 'Nenhum target cadastrado. Vá em **Targets** e adicione uma URL.'
    return [
      `**Targets (${context.targets.length}):**`,
      ...context.targets.map(
        (t) =>
          `- **${t.name}** (\`${t.id}\`)\n  URL: ${t.url}\n  Campos: ${t.fields.map((f) => f.name).join(', ')}`
      ),
    ].join('\n')
  }

  if (/execu|result|rodou|extrai/.test(lower)) {
    if (!context.recent_runs.length) return 'Nenhuma execução recente. Rode `pnpm crawl` no servidor.'
    return [
      `**Últimas execuções:**`,
      ...context.recent_runs.slice(0, 5).map(
        (r) => `- ${r.target_name}: ${r.status}, ${r.items_count} itens (${new Date(r.created_at).toLocaleString('pt-BR')})`
      ),
    ].join('\n')
  }

  return [
    `Entendi. Tenho contexto de **${context.targets.length}** target(s), **${context.recent_runs.length}** execução(ões) e **${context.recent_failures.length}** falha(s).`,
    ``,
    `Exemplos do que posso ajudar:`,
    `- "Qual foi o último erro?"`,
    `- "Liste os targets"`,
    `- "Como corrigir o seletor?"`,
    ``,
    `_(Modo básico — adicione OPENAI_API_KEY no Wrangler para respostas com IA generativa.)_`,
  ].join('\n')
}

export async function handleChat(
  store: Store,
  env: AppEnv,
  body: z.infer<typeof chatRequestSchema>,
  aiBinding?: Ai
) {
  const context = await buildChatContext(store)
  const history = body.history ?? []
  const messages = buildMessages(body.message, history, context)
  const openaiKey = env.OPENAI_API_KEY

  let reply: string
  let mode: 'openai' | 'workers-ai' | 'fallback' = 'fallback'

  if (openaiKey) {
    try {
      reply = await callOpenAI(openaiKey, messages)
      mode = 'openai'
      return { reply, mode, context_summary: summarize(context) }
    } catch {
      /* tenta Workers AI */
    }
  }

  if (aiBinding) {
    try {
      reply = await callWorkersAI(aiBinding, messages)
      mode = 'workers-ai'
      return { reply, mode, context_summary: summarize(context) }
    } catch {
      /* fallback */
    }
  }

  reply = fallbackReply(body.message, context)
  return { reply, mode, context_summary: summarize(context) }
}

function summarize(context: Awaited<ReturnType<typeof buildChatContext>>) {
  return {
    failures: context.recent_failures.length,
    targets: context.targets.length,
    runs: context.recent_runs.length,
  }
}
