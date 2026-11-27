import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { AGENT_DOCS } from './agent-docs.js'
import { checkWorkerKey, requireAuth } from './auth.js'
import { adminKey, getEnv, type AppEnv } from './env.js'
import {
  crawlFailureSchema,
  crawlSuccessSchema,
  crawlTargetSchema,
  createTokenSchema,
  n8nIntegrationSchema,
  rateLimitConfigSchema,
} from './schemas.js'
import { chatRequestSchema, handleChat } from './chat.js'
import { autocorrectRequestSchema, getAutocorrectStatus, runAutocorrect } from './autocorrect.js'
import { runScheduledCrawls } from './crawler-run.js'
import { sendN8nFailureWebhook, sendN8nTestWebhook } from './n8n.js'
import { handleTelegramWebhook } from './telegram.js'
import type { Store } from './store-interface.js'

export type WorkerBindings = AppEnv & { DB: D1Database; AI?: Ai }

export function createApp(getStore: (c?: { env?: WorkerBindings }) => Store) {
  const app = new Hono<{ Bindings: WorkerBindings }>()

  app.use('*', async (c, next) => {
    const env = getEnv(c)
    const allowed = (env.CORS_ORIGIN?.split(',') ?? ['http://localhost:5173', 'https://monitor.coresystemstgr.com'])
      .map((o) => o.trim())
      .filter(Boolean)
    return cors({
      origin: (origin) => {
        if (!origin) return allowed[0]
        if (allowed.includes(origin)) return origin
        if (/^https:\/\/[\w-]+\.pages\.dev$/.test(origin)) return origin
        return undefined
      },
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'x-api-key', 'x-admin-key'],
    })(c, next)
  })

  app.get('/api/health', (c) => c.json({ ok: true, service: 'coresystemstgr-crawler-api', runtime: c.env?.DB ? 'cloudflare' : 'node' }))

  app.post('/api/cron/run', async (c) => {
    if (!c.env?.DB) return c.json({ error: 'Cron só roda no Worker Cloudflare' }, 400)
    const env = getEnv(c)
    const secret = c.req.header('x-cron-secret')
    if (env.CRON_SECRET && secret !== env.CRON_SECRET) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    const force = c.req.query('force') === '1'
    const result = await runScheduledCrawls(c.env, { force })
    return c.json({ ok: true, ...result })
  })

  app.post('/api/webhooks/telegram/:secret', async (c) => {
    const env = getEnv(c)
    const expected = env.TELEGRAM_WEBHOOK_SECRET
    if (!expected || c.req.param('secret') !== expected) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    const update = await c.req.json()
    const result = await handleTelegramWebhook(getStore(c), env, update, c.env.AI)
    return c.json({ ok: true, ...result })
  })

  app.post('/api/crawls/success', async (c) => {
    if (!checkWorkerKey(c)) return c.json({ error: 'Unauthorized' }, 401)
    const store = getStore(c)
    const body = crawlSuccessSchema.parse(await c.req.json())
    const saved = await store.addSuccess({
      id: body.runId,
      target_id: body.targetId,
      target_name: body.targetName,
      url: body.url,
      status: 'success',
      items_count: body.items.length,
      duration_ms: body.durationMs,
      error_message: null,
      created_at: new Date().toISOString(),
    }, body.items)
    return c.json({ ok: true, runId: body.runId, ...saved })
  })

  app.post('/api/crawls/failure', async (c) => {
    if (!checkWorkerKey(c)) return c.json({ error: 'Unauthorized' }, 401)
    const store = getStore(c)
    const body = crawlFailureSchema.parse(await c.req.json())
    const htmlPath: string | null = null
    await store.addFailure({
      id: body.failureId,
      target_id: body.targetId,
      target_name: body.targetName,
      url: body.url,
      error_message: body.errorMessage,
      selector: body.selector ?? null,
      html_path: htmlPath,
      html_snippet: body.htmlSnippet ?? null,
      created_at: new Date().toISOString(),
    })
    const env = getEnv(c)
    const n8n = await sendN8nFailureWebhook(store, env, body)
    return c.json({ ok: true, failureId: body.failureId, n8n })
  })

  const admin = new Hono<{ Bindings: WorkerBindings }>()
  admin.use('*', (c, next) => requireAuth(getStore(c), 'admin')(c, next))

  admin.get('/stats', async (c) => c.json(await getStore(c).getStats()))
  admin.get('/targets', async (c) => c.json({ targets: await getStore(c).getTargets() }))
  admin.get('/targets/:id', async (c) => {
    const target = await getStore(c).getTarget(c.req.param('id'))
    if (!target) return c.json({ error: 'Not found' }, 404)
    return c.json({ target })
  })
  admin.post('/targets', async (c) => {
    const body = crawlTargetSchema.parse(await c.req.json())
    const target = await getStore(c).upsertTarget({ ...body, id: body.id ?? crypto.randomUUID() })
    return c.json({ target }, 201)
  })
  admin.put('/targets/:id', async (c) => {
    const body = crawlTargetSchema.parse(await c.req.json())
    const target = await getStore(c).upsertTarget({ ...body, id: c.req.param('id') })
    return c.json({ target })
  })
  admin.delete('/targets/:id', async (c) => {
    await getStore(c).deleteTarget(c.req.param('id'))
    return c.json({ ok: true })
  })
  admin.get('/crawls', async (c) => {
    const limit = Number(c.req.query('limit') ?? 50)
    const targetId = c.req.query('targetId') ?? undefined
    return c.json({ runs: await getStore(c).getRuns(limit, targetId) })
  })
  admin.get('/crawls/:runId/items', async (c) => c.json({ items: await getStore(c).getItems(c.req.param('runId')) }))
  admin.get('/failures', async (c) => c.json({ failures: await getStore(c).getFailures(Number(c.req.query('limit') ?? 50)) }))
  admin.get('/tokens', async (c) => c.json({ tokens: await getStore(c).listTokens() }))
  admin.post('/tokens', async (c) => {
    const body = createTokenSchema.parse(await c.req.json())
    const created = await getStore(c).createToken(body.name, body.scopes)
    return c.json({
      token: created.token,
      meta: { id: created.meta.id, name: created.meta.name, token_prefix: created.meta.token_prefix, scopes: created.meta.scopes, created_at: created.meta.created_at },
      warning: 'Guarde este token agora. Ele não será exibido novamente.',
    }, 201)
  })
  admin.delete('/tokens/:id', async (c) => {
    await getStore(c).revokeToken(c.req.param('id'))
    return c.json({ ok: true })
  })
  admin.get('/integrations/n8n', async (c) => c.json({ integration: await getStore(c).getN8nIntegration() }))
  admin.put('/integrations/n8n', async (c) => {
    const body = n8nIntegrationSchema.parse(await c.req.json())
    const integration = await getStore(c).setN8nIntegration(body)
    return c.json({ integration })
  })
  admin.post('/integrations/n8n/test', async (c) => {
    const result = await sendN8nTestWebhook(getStore(c), getEnv(c))
    return c.json({ result })
  })
  admin.get('/integrations/rate-limit', async (c) => c.json({ config: await getStore(c).getRateLimitConfig() }))
  admin.put('/integrations/rate-limit', async (c) => {
    const body = rateLimitConfigSchema.parse(await c.req.json())
    return c.json({ config: await getStore(c).setRateLimitConfig(body) })
  })
  admin.get('/agent-docs', (c) => c.json(AGENT_DOCS))
  admin.post('/chat', async (c) => {
    const body = chatRequestSchema.parse(await c.req.json())
    const result = await handleChat(getStore(c), getEnv(c), body, c.env.AI)
    return c.json(result)
  })

  app.route('/api/admin', admin)

  const agent = new Hono<{ Bindings: WorkerBindings }>()
  agent.use('*', (c, next) => requireAuth(getStore(c), 'token', 'read')(c, next))
  agent.get('/docs', (c) => c.json(AGENT_DOCS))
  agent.get('/targets', async (c) => c.json({ targets: await getStore(c).getTargets() }))
  agent.get('/targets/:id', async (c) => {
    const target = await getStore(c).getTarget(c.req.param('id'))
    if (!target) return c.json({ error: 'Not found' }, 404)
    return c.json({ target })
  })
  agent.post('/targets', (c, next) => requireAuth(getStore(c), 'token', 'write')(c, next), async (c) => {
    const body = crawlTargetSchema.parse(await c.req.json())
    return c.json({ target: await getStore(c).upsertTarget({ ...body, id: body.id ?? crypto.randomUUID() }) }, 201)
  })
  agent.put('/targets/:id', (c, next) => requireAuth(getStore(c), 'token', 'write')(c, next), async (c) => {
    const body = crawlTargetSchema.parse(await c.req.json())
    return c.json({ target: await getStore(c).upsertTarget({ ...body, id: c.req.param('id') }) })
  })
  agent.post('/crawl/:id', (c, next) => requireAuth(getStore(c), 'token', 'crawl')(c, next), async (c) => {
    const target = await getStore(c).getTarget(c.req.param('id'))
    if (!target) return c.json({ error: 'Target not found' }, 404)
    return c.json({ ok: true, message: 'Dispare o cron do Worker ou N8N para executar.', targetId: target.id })
  })
  agent.get('/runs', async (c) => c.json({ runs: await getStore(c).getRuns(Number(c.req.query('limit') ?? 20), c.req.query('targetId') ?? undefined) }))
  agent.get('/runs/:runId/items', async (c) => c.json({ items: await getStore(c).getItems(c.req.param('runId')) }))
  agent.get('/failures', async (c) => c.json({ failures: await getStore(c).getFailures(Number(c.req.query('limit') ?? 20)) }))
  agent.get('/autocorrect/:id/status', async (c) =>
    c.json(await getAutocorrectStatus(getStore(c), c.req.param('id')))
  )
  agent.post('/autocorrect/:id', (c, next) => requireAuth(getStore(c), 'token', 'write')(c, next), async (c) => {
    const body = autocorrectRequestSchema.parse(await c.req.json().catch(() => ({})))
    const result = await runAutocorrect(getStore(c), getEnv(c), c.req.param('id'), body, c.env.AI)
    if (!result.ok) return c.json(result, result.error?.startsWith('rate_limit') ? 429 : 400)
    return c.json(result)
  })

  app.route('/api/agent', agent)

  app.get('/api/worker/targets', async (c) => {
    if (!checkWorkerKey(c)) return c.json({ error: 'Unauthorized' }, 401)
    const store = getStore(c)
    const id = c.req.query('id')
    if (id) {
      const target = await store.getTarget(id)
      if (!target?.enabled) return c.json({ error: 'Not found' }, 404)
      return c.json({ targets: [target] })
    }
    return c.json({ targets: await store.getTargets(true) })
  })

  app.get('/api/worker/latest-items', async (c) => {
    if (!checkWorkerKey(c)) return c.json({ error: 'Unauthorized' }, 401)
    const targetId = c.req.query('targetId')
    if (!targetId) return c.json({ error: 'targetId required' }, 400)
    const store = getStore(c)
    const values = await store.getLatestItemValues(targetId)
    return c.json({ targetId, values: Object.fromEntries(values) })
  })

  return app
}
