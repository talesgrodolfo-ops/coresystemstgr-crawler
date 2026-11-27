import { filterChangedItems, itemKey } from './dedupe-items.js'
import type { Store } from './store-interface.js'
import { defaultCrawlSchedule } from './crawl-schedule.js'
import type {
  ApiToken,
  CrawlRun,
  CrawlSchedule,
  CrawlTarget,
  N8nIntegrationConfig,
  RateLimitConfig,
  TelegramPending,
} from './types.js'

const N8N_KEYS = {
  webhookUrl: 'n8n_webhook_url',
  conversationContactId: 'n8n_conversation_contact_id',
} as const

const RATE_KEYS = {
  perTarget: 'rate_limit_per_target',
  global: 'rate_limit_global',
} as const

const SCHEDULE_KEYS = {
  intervalMinutes: 'crawl_interval_minutes',
  lastRunAt: 'crawl_last_run_at',
  pausedUntil: 'crawl_paused_until',
  antibotBlockActive: 'crawl_antibot_active',
  lastAntibotAlertAt: 'crawl_antibot_last_alert_at',
} as const

async function readSetting(db: D1Database, key: string) {
  const row = await db.prepare('SELECT value FROM app_settings WHERE key = ?').bind(key).first()
  return row ? String((row as Record<string, unknown>).value) : ''
}

async function writeSetting(db: D1Database, key: string, value: string) {
  const now = new Date().toISOString()
  await db
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .bind(key, value, now)
    .run()
}

function hashToken(token: string) {
  const data = new TextEncoder().encode(token)
  return crypto.subtle.digest('SHA-256', data).then((buf) =>
    [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
  )
}

function rowToTarget(row: Record<string, unknown>): CrawlTarget {
  return {
    id: String(row.id),
    name: String(row.name),
    url: String(row.url),
    enabled: Boolean(row.enabled),
    crawl_mode: row.crawl_mode as CrawlTarget['crawl_mode'],
    allowed_url_patterns: JSON.parse(String(row.allowed_url_patterns || '[]')),
    stop_url_patterns: JSON.parse(String(row.stop_url_patterns || '[]')),
    max_pages: Number(row.max_pages),
    max_depth: Number(row.max_depth),
    fields: JSON.parse(String(row.fields)),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  }
}

async function getLatestItemValues(db: D1Database, targetId: string) {
  const { results } = await db
    .prepare(
      `SELECT ci.page_url, ci.field_name, ci.field_value
       FROM crawl_items ci
       INNER JOIN crawl_runs cr ON cr.id = ci.run_id
       WHERE cr.target_id = ?
       ORDER BY cr.created_at DESC, ci.id DESC`
    )
    .bind(targetId)
    .all()

  const map = new Map<string, string>()
  for (const row of results ?? []) {
    const r = row as Record<string, unknown>
    const key = itemKey(String(r.page_url), String(r.field_name))
    if (!map.has(key)) map.set(key, String(r.field_value))
  }
  return map
}

export function createD1Store(db: D1Database): Store {
  return {
    async getTargets(enabledOnly = false) {
      const q = enabledOnly
        ? 'SELECT * FROM targets WHERE enabled = 1 ORDER BY updated_at DESC'
        : 'SELECT * FROM targets ORDER BY updated_at DESC'
      const { results } = await db.prepare(q).all()
      return (results ?? []).map((r) => rowToTarget(r as Record<string, unknown>))
    },
    async getTarget(id) {
      const row = await db.prepare('SELECT * FROM targets WHERE id = ?').bind(id).first()
      return row ? rowToTarget(row as Record<string, unknown>) : null
    },
    async upsertTarget(target) {
      const now = new Date().toISOString()
      const existing = await this.getTarget(target.id)
      const record: CrawlTarget = {
        ...target,
        created_at: target.created_at ?? existing?.created_at ?? now,
        updated_at: now,
      }
      await db.prepare(
        `INSERT INTO targets (id,name,url,enabled,crawl_mode,allowed_url_patterns,stop_url_patterns,max_pages,max_depth,fields,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, url=excluded.url, enabled=excluded.enabled, crawl_mode=excluded.crawl_mode,
           allowed_url_patterns=excluded.allowed_url_patterns, stop_url_patterns=excluded.stop_url_patterns,
           max_pages=excluded.max_pages, max_depth=excluded.max_depth, fields=excluded.fields, updated_at=excluded.updated_at`
      ).bind(
        record.id, record.name, record.url, record.enabled ? 1 : 0, record.crawl_mode,
        JSON.stringify(record.allowed_url_patterns), JSON.stringify(record.stop_url_patterns),
        record.max_pages, record.max_depth, JSON.stringify(record.fields),
        record.created_at, record.updated_at
      ).run()
      return record
    },
    async deleteTarget(id) {
      await db.prepare('DELETE FROM targets WHERE id = ?').bind(id).run()
    },
    async getLatestItemValues(targetId) {
      return getLatestItemValues(db, targetId)
    },
    async addSuccess(run, items) {
      const latest = await getLatestItemValues(db, run.target_id)
      const { items: changed, skipped } = filterChangedItems(items, latest)

      if (!changed.length) {
        return { saved: false, itemsSaved: 0, itemsSkipped: skipped }
      }

      await db
        .prepare(
          `INSERT INTO crawl_runs (id,target_id,target_name,url,status,items_count,duration_ms,error_message,created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`
        )
        .bind(
          run.id,
          run.target_id,
          run.target_name,
          run.url,
          run.status,
          changed.length,
          run.duration_ms,
          run.error_message,
          run.created_at
        )
        .run()

      const stmt = db.prepare('INSERT INTO crawl_items (run_id,page_url,field_name,field_value) VALUES (?,?,?,?)')
      for (const item of changed) {
        await stmt.bind(run.id, item.pageUrl, item.name, item.value).run()
      }

      return { saved: true, itemsSaved: changed.length, itemsSkipped: skipped }
    },
    async addFailure(failure) {
      await db.prepare(
        `INSERT INTO crawl_failures (id,target_id,target_name,url,error_message,selector,html_snippet,created_at)
         VALUES (?,?,?,?,?,?,?,?)`
      ).bind(
        failure.id, failure.target_id, failure.target_name, failure.url,
        failure.error_message, failure.selector, failure.html_snippet ?? failure.html_path, failure.created_at
      ).run()
    },
    async getStats() {
      const totals = await db.prepare(
        `SELECT
          (SELECT COUNT(*) FROM crawl_runs) as total_runs,
          (SELECT COUNT(*) FROM crawl_runs WHERE status='success') as success_runs,
          (SELECT COUNT(*) FROM crawl_failures) as total_failures,
          (SELECT COUNT(*) FROM crawl_items) as total_items,
          (SELECT COUNT(*) FROM targets WHERE enabled=1) as active_targets`
      ).first()
      const { results } = await db.prepare(
        `SELECT date(created_at) as day, COUNT(*) as runs,
          SUM(CASE WHEN status='success' THEN 1 ELSE 0 END) as successes
         FROM crawl_runs WHERE created_at >= datetime('now','-7 days')
         GROUP BY date(created_at) ORDER BY day ASC`
      ).all()
      const t = totals as Record<string, number>
      return {
        totals: {
          total_runs: Number(t.total_runs ?? 0),
          success_runs: Number(t.success_runs ?? 0),
          total_failures: Number(t.total_failures ?? 0),
          total_items: Number(t.total_items ?? 0),
          active_targets: Number(t.active_targets ?? 0),
        },
        last7Days: (results ?? []).map((r) => ({
          day: String((r as Record<string, unknown>).day),
          runs: Number((r as Record<string, unknown>).runs),
          successes: Number((r as Record<string, unknown>).successes),
        })),
      }
    },
    async getRuns(limit, targetId) {
      const q = targetId
        ? 'SELECT * FROM crawl_runs WHERE target_id = ? ORDER BY created_at DESC LIMIT ?'
        : 'SELECT * FROM crawl_runs ORDER BY created_at DESC LIMIT ?'
      const stmt = db.prepare(q)
      const { results } = targetId
        ? await stmt.bind(targetId, limit).all()
        : await stmt.bind(limit).all()
      return (results ?? []) as CrawlRun[]
    },
    async getFailures(limit) {
      const { results } = await db.prepare(
        'SELECT id,target_id,target_name,url,error_message,selector,html_snippet,created_at FROM crawl_failures ORDER BY created_at DESC LIMIT ?'
      ).bind(limit).all()
      return (results ?? []).map((r) => {
        const row = r as Record<string, unknown>
        return {
          id: String(row.id),
          target_id: String(row.target_id),
          target_name: String(row.target_name),
          url: String(row.url),
          error_message: String(row.error_message),
          selector: row.selector ? String(row.selector) : null,
          html_path: null,
          html_snippet: row.html_snippet ? String(row.html_snippet) : null,
          created_at: String(row.created_at),
        }
      })
    },
    async getItems(runId) {
      const { results } = await db.prepare(
        'SELECT run_id,page_url,field_name,field_value FROM crawl_items WHERE run_id = ? ORDER BY id ASC'
      ).bind(runId).all()
      return (results ?? []).map((r) => {
        const row = r as Record<string, unknown>
        return {
          run_id: String(row.run_id),
          page_url: String(row.page_url),
          field_name: String(row.field_name),
          field_value: String(row.field_value),
        }
      })
    },
    async listTokens() {
      const { results } = await db.prepare('SELECT id,name,token_prefix,scopes,created_at,last_used_at FROM api_tokens ORDER BY created_at DESC').all()
      return (results ?? []).map((r) => {
        const row = r as Record<string, unknown>
        return {
          id: String(row.id),
          name: String(row.name),
          token_prefix: String(row.token_prefix),
          scopes: JSON.parse(String(row.scopes)) as ApiToken['scopes'],
          created_at: String(row.created_at),
          last_used_at: row.last_used_at ? String(row.last_used_at) : null,
        }
      })
    },
    async createToken(name, scopes) {
      const raw = `cst_${crypto.randomUUID().replace(/-/g, '')}${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`
      const tokenHash = await hashToken(raw)
      const meta: ApiToken = {
        id: crypto.randomUUID(),
        name,
        token_hash: tokenHash,
        token_prefix: raw.slice(0, 12),
        scopes,
        created_at: new Date().toISOString(),
        last_used_at: null,
      }
      await db.prepare(
        'INSERT INTO api_tokens (id,name,token_hash,token_prefix,scopes,created_at,last_used_at) VALUES (?,?,?,?,?,?,?)'
      ).bind(meta.id, meta.name, meta.token_hash, meta.token_prefix, JSON.stringify(scopes), meta.created_at, null).run()
      return { token: raw, meta }
    },
    async revokeToken(id) {
      await db.prepare('DELETE FROM api_tokens WHERE id = ?').bind(id).run()
    },
    async validateToken(raw, requiredScope) {
      const tokenHash = await hashToken(raw)
      const row = await db.prepare('SELECT * FROM api_tokens WHERE token_hash = ?').bind(tokenHash).first()
      if (!row) return null
      const found = row as Record<string, unknown>
      const scopes = JSON.parse(String(found.scopes)) as ApiToken['scopes']
      if (requiredScope && !scopes.includes(requiredScope) && !scopes.includes('agent')) return null
      await db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').bind(new Date().toISOString(), found.id).run()
      return {
        id: String(found.id),
        name: String(found.name),
        token_hash: String(found.token_hash),
        token_prefix: String(found.token_prefix),
        scopes,
        created_at: String(found.created_at),
        last_used_at: new Date().toISOString(),
      }
    },
    async getN8nIntegration() {
      const [webhookUrl, conversationContactId] = await Promise.all([
        readSetting(db, N8N_KEYS.webhookUrl),
        readSetting(db, N8N_KEYS.conversationContactId),
      ])
      return { webhookUrl, conversationContactId }
    },
    async setN8nIntegration(config: N8nIntegrationConfig) {
      await Promise.all([
        writeSetting(db, N8N_KEYS.webhookUrl, config.webhookUrl),
        writeSetting(db, N8N_KEYS.conversationContactId, config.conversationContactId),
      ])
      return config
    },
    async getRateLimitConfig() {
      const [perTarget, global] = await Promise.all([
        readSetting(db, RATE_KEYS.perTarget),
        readSetting(db, RATE_KEYS.global),
      ])
      return {
        perTargetPerHour: Number(perTarget) || 3,
        globalPerHour: Number(global) || 10,
      }
    },
    async setRateLimitConfig(config: RateLimitConfig) {
      await Promise.all([
        writeSetting(db, RATE_KEYS.perTarget, String(config.perTargetPerHour)),
        writeSetting(db, RATE_KEYS.global, String(config.globalPerHour)),
      ])
      return config
    },
    async getCrawlSchedule() {
      const defaults = defaultCrawlSchedule()
      const [interval, lastRunAt, pausedUntil, antibotActive, lastAlert] = await Promise.all([
        readSetting(db, SCHEDULE_KEYS.intervalMinutes),
        readSetting(db, SCHEDULE_KEYS.lastRunAt),
        readSetting(db, SCHEDULE_KEYS.pausedUntil),
        readSetting(db, SCHEDULE_KEYS.antibotBlockActive),
        readSetting(db, SCHEDULE_KEYS.lastAntibotAlertAt),
      ])
      return {
        intervalMinutes: Number(interval) || defaults.intervalMinutes,
        lastRunAt: lastRunAt || null,
        pausedUntil: pausedUntil || null,
        antibotBlockActive: antibotActive === '1',
        lastAntibotAlertAt: lastAlert || null,
      } satisfies CrawlSchedule
    },
    async setCrawlSchedule(schedule: Partial<CrawlSchedule>) {
      const current = await this.getCrawlSchedule()
      const next: CrawlSchedule = { ...current, ...schedule }
      await Promise.all([
        writeSetting(db, SCHEDULE_KEYS.intervalMinutes, String(next.intervalMinutes)),
        writeSetting(db, SCHEDULE_KEYS.lastRunAt, next.lastRunAt ?? ''),
        writeSetting(db, SCHEDULE_KEYS.pausedUntil, next.pausedUntil ?? ''),
        writeSetting(db, SCHEDULE_KEYS.antibotBlockActive, next.antibotBlockActive ? '1' : '0'),
        writeSetting(db, SCHEDULE_KEYS.lastAntibotAlertAt, next.lastAntibotAlertAt ?? ''),
      ])
      return next
    },
    async countRateLimitEvents(bucket, windowMs) {
      const since = new Date(Date.now() - windowMs).toISOString()
      const row = await db
        .prepare('SELECT COUNT(*) as c FROM rate_limit_events WHERE bucket = ? AND created_at >= ?')
        .bind(bucket, since)
        .first()
      return Number((row as Record<string, unknown> | null)?.c ?? 0)
    },
    async addRateLimitEvent(bucket) {
      await db
        .prepare('INSERT INTO rate_limit_events (bucket, created_at) VALUES (?, ?)')
        .bind(bucket, new Date().toISOString())
        .run()
    },
    async createTelegramPending(pending: TelegramPending) {
      await db
        .prepare(
          `INSERT INTO telegram_pending (id, chat_id, target_id, failure_id, target_name, error_message, status, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          pending.id,
          pending.chat_id,
          pending.target_id,
          pending.failure_id,
          pending.target_name,
          pending.error_message,
          pending.status,
          pending.created_at,
          pending.expires_at
        )
        .run()
    },
    async getLatestTelegramPending(chatId) {
      const now = new Date().toISOString()
      const row = await db
        .prepare(
          `SELECT * FROM telegram_pending
           WHERE chat_id = ? AND status = 'waiting' AND expires_at > ?
           ORDER BY created_at DESC LIMIT 1`
        )
        .bind(chatId, now)
        .first()
      if (!row) return null
      const r = row as Record<string, unknown>
      return {
        id: String(r.id),
        chat_id: String(r.chat_id),
        target_id: String(r.target_id),
        failure_id: String(r.failure_id),
        target_name: String(r.target_name),
        error_message: String(r.error_message),
        status: r.status as TelegramPending['status'],
        created_at: String(r.created_at),
        expires_at: String(r.expires_at),
      }
    },
    async resolveTelegramPending(chatId, targetId, failureId) {
      await db
        .prepare(
          `UPDATE telegram_pending SET status = 'resolved'
           WHERE chat_id = ? AND target_id = ? AND failure_id = ? AND status = 'waiting'`
        )
        .bind(chatId, targetId, failureId)
        .run()
    },
  }
}
