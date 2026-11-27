import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defaultCrawlSchedule } from './crawl-schedule.js'
import { filterChangedItems, itemKey } from './dedupe-items.js'
import type { Store } from './store-interface.js'
import type {
  ApiToken,
  CrawlTarget,
  N8nIntegrationConfig,
  RateLimitConfig,
  StoreData,
  TelegramPending,
} from './types.js'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const dbPath = resolve(rootDir, 'data', 'store.json')
const legacyTargets = resolve(rootDir, 'config', 'targets.json')

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

function empty(): StoreData {
  return {
    targets: [],
    runs: [],
    items: [],
    failures: [],
    tokens: [],
    n8n: { webhookUrl: '', conversationContactId: '' },
    rateLimit: { perTargetPerHour: 3, globalPerHour: 10 },
    rateLimitEvents: [],
    telegramPending: [],
    crawlSchedule: defaultCrawlSchedule(),
  }
}

function migrateLegacy(data: StoreData): StoreData {
  if (data.targets.length || !existsSync(legacyTargets)) return data
  const legacy = JSON.parse(readFileSync(legacyTargets, 'utf-8')) as {
    targets: Array<{ id: string; name: string; url: string; fields: CrawlTarget['fields'] }>
  }
  const now = new Date().toISOString()
  data.targets = legacy.targets.map((t) => ({
    id: t.id,
    name: t.name,
    url: t.url,
    enabled: true,
    crawl_mode: 'single' as const,
    allowed_url_patterns: [],
    stop_url_patterns: [],
    max_pages: 1,
    max_depth: 0,
    fields: t.fields,
    created_at: now,
    updated_at: now,
  }))
  return data
}

function load(): StoreData {
  mkdirSync(dirname(dbPath), { recursive: true })
  if (!existsSync(dbPath)) {
    const data = migrateLegacy(empty())
    writeFileSync(dbPath, JSON.stringify(data, null, 2))
    return data
  }
  const data = JSON.parse(readFileSync(dbPath, 'utf-8')) as StoreData
  if (!data.tokens) data.tokens = []
  if (!data.targets) data.targets = []
  if (!data.n8n) data.n8n = { webhookUrl: '', conversationContactId: '' }
  if (!data.rateLimit) data.rateLimit = { perTargetPerHour: 3, globalPerHour: 10 }
  if (!data.rateLimitEvents) data.rateLimitEvents = []
  if (!data.telegramPending) data.telegramPending = []
  if (!data.crawlSchedule) data.crawlSchedule = defaultCrawlSchedule()
  return migrateLegacy(data)
}

function save(data: StoreData) {
  writeFileSync(dbPath, JSON.stringify(data, null, 2))
}

export function createFileStore(): Store {
  return {
    async getTargets(enabledOnly = false) {
      const targets = load().targets
      return enabledOnly ? targets.filter((t) => t.enabled) : targets
    },
    async getTarget(id) {
      return load().targets.find((t) => t.id === id) ?? null
    },
    async upsertTarget(target) {
      const data = load()
      const now = new Date().toISOString()
      const idx = data.targets.findIndex((t) => t.id === target.id)
      const record: CrawlTarget = {
        ...target,
        created_at: target.created_at ?? (idx >= 0 ? data.targets[idx].created_at : now),
        updated_at: now,
      }
      if (idx >= 0) data.targets[idx] = record
      else data.targets.push(record)
      save(data)
      return record
    },
    async deleteTarget(id) {
      const data = load()
      data.targets = data.targets.filter((t) => t.id !== id)
      save(data)
    },
    async getLatestItemValues(targetId) {
      const data = load()
      const latestByKey = new Map<string, { at: string; value: string }>()
      for (const item of data.items) {
        const r = data.runs.find((runRow) => runRow.id === item.run_id)
        if (!r || r.target_id !== targetId) continue
        const key = itemKey(item.page_url, item.field_name)
        const prev = latestByKey.get(key)
        if (!prev || r.created_at > prev.at) {
          latestByKey.set(key, { at: r.created_at, value: item.field_value })
        }
      }
      return new Map([...latestByKey.entries()].map(([k, v]) => [k, v.value]))
    },
    async addSuccess(run, items) {
      const data = load()
      const latestValues = await this.getLatestItemValues(run.target_id)
      const { items: changed, skipped } = filterChangedItems(items, latestValues)

      if (!changed.length) {
        return { saved: false, itemsSaved: 0, itemsSkipped: skipped }
      }

      data.runs.unshift({ ...run, items_count: changed.length })
      for (const item of changed) {
        data.items.push({ run_id: run.id, page_url: item.pageUrl, field_name: item.name, field_value: item.value })
      }
      save(data)
      return { saved: true, itemsSaved: changed.length, itemsSkipped: skipped }
    },
    async addFailure(failure) {
      const data = load()
      data.failures.unshift(failure)
      save(data)
    },
    async getStats() {
      const data = load()
      const total_runs = data.runs.length
      const success_runs = data.runs.filter((r) => r.status === 'success').length
      const total_failures = data.failures.length
      const total_items = data.items.length
      const active_targets = data.targets.filter((t) => t.enabled).length
      const dayMap = new Map<string, { runs: number; successes: number }>()
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000
      for (const run of data.runs) {
        if (new Date(run.created_at).getTime() < cutoff) continue
        const day = run.created_at.slice(0, 10)
        const entry = dayMap.get(day) ?? { runs: 0, successes: 0 }
        entry.runs++
        if (run.status === 'success') entry.successes++
        dayMap.set(day, entry)
      }
      const last7Days = [...dayMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, v]) => ({ day, runs: v.runs, successes: v.successes }))
      return { totals: { total_runs, success_runs, total_failures, total_items, active_targets }, last7Days }
    },
    async getRuns(limit, targetId) {
      let runs = load().runs
      if (targetId) runs = runs.filter((r) => r.target_id === targetId)
      return runs.slice(0, limit)
    },
    async getFailures(limit) {
      return load().failures.slice(0, limit)
    },
    async getItems(runId) {
      return load().items.filter((i) => i.run_id === runId)
    },
    async listTokens() {
      return load().tokens.map((t) => ({
        id: t.id, name: t.name, token_prefix: t.token_prefix, scopes: t.scopes,
        created_at: t.created_at, last_used_at: t.last_used_at,
      }))
    },
    async createToken(name, scopes) {
      const raw = `cst_${randomBytes(24).toString('hex')}`
      const data = load()
      const token: ApiToken = {
        id: randomUUID(), name, token_hash: hashToken(raw), token_prefix: raw.slice(0, 12),
        scopes, created_at: new Date().toISOString(), last_used_at: null,
      }
      data.tokens.push(token)
      save(data)
      return { token: raw, meta: token }
    },
    async revokeToken(id) {
      const data = load()
      data.tokens = data.tokens.filter((t) => t.id !== id)
      save(data)
    },
    async validateToken(raw, requiredScope) {
      const data = load()
      const found = data.tokens.find((t) => t.token_hash === hashToken(raw))
      if (!found) return null
      if (requiredScope && !found.scopes.includes(requiredScope) && !found.scopes.includes('agent')) return null
      found.last_used_at = new Date().toISOString()
      save(data)
      return found
    },
    async getN8nIntegration() {
      const data = load()
      return data.n8n ?? { webhookUrl: '', conversationContactId: '' }
    },
    async setN8nIntegration(config: N8nIntegrationConfig) {
      const data = load()
      data.n8n = config
      save(data)
      return config
    },
    async getRateLimitConfig() {
      return load().rateLimit ?? { perTargetPerHour: 3, globalPerHour: 10 }
    },
    async setRateLimitConfig(config: RateLimitConfig) {
      const data = load()
      data.rateLimit = config
      save(data)
      return config
    },
    async getCrawlSchedule() {
      return load().crawlSchedule ?? defaultCrawlSchedule()
    },
    async setCrawlSchedule(schedule) {
      const data = load()
      data.crawlSchedule = { ...(data.crawlSchedule ?? defaultCrawlSchedule()), ...schedule }
      save(data)
      return data.crawlSchedule
    },
    async countRateLimitEvents(bucket, windowMs) {
      const since = Date.now() - windowMs
      return load().rateLimitEvents?.filter((e) => e.bucket === bucket && new Date(e.created_at).getTime() >= since).length ?? 0
    },
    async addRateLimitEvent(bucket) {
      const data = load()
      data.rateLimitEvents = data.rateLimitEvents ?? []
      data.rateLimitEvents.push({ bucket, created_at: new Date().toISOString() })
      if (data.rateLimitEvents.length > 5000) data.rateLimitEvents = data.rateLimitEvents.slice(-3000)
      save(data)
    },
    async createTelegramPending(pending: TelegramPending) {
      const data = load()
      data.telegramPending = data.telegramPending ?? []
      data.telegramPending.unshift(pending)
      save(data)
    },
    async getLatestTelegramPending(chatId) {
      const now = Date.now()
      return (
        load().telegramPending?.find(
          (p) => p.chat_id === chatId && p.status === 'waiting' && new Date(p.expires_at).getTime() > now
        ) ?? null
      )
    },
    async resolveTelegramPending(chatId, targetId, failureId) {
      const data = load()
      for (const p of data.telegramPending ?? []) {
        if (p.chat_id === chatId && p.target_id === targetId && p.failure_id === failureId) {
          p.status = 'resolved'
        }
      }
      save(data)
    },
  }
}
