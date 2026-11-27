import { AntibotBlockError, collectNewItems, fetchHtml } from './crawl-collect.js'
import { markCrawlRun, shouldRunCrawl } from './crawl-schedule.js'
import type { AppEnv } from './env.js'
import { getEnv } from './env.js'
import { sendN8nAntibotWebhook, sendN8nFailureWebhook } from './n8n.js'
import { sendTelegramAntibotAlert } from './telegram.js'
import type { Store } from './store-interface.js'
import type { CrawlTarget } from './types.js'
import type { WorkerBindings } from './app.js'
import { createD1Store } from './store-d1.js'

async function handleAntibotBlock(
  store: Store,
  env: AppEnv,
  target: CrawlTarget,
  error: AntibotBlockError
) {
  const failureId = crypto.randomUUID()
  const message = error.message

  await store.addFailure({
    id: failureId,
    target_id: target.id,
    target_name: target.name,
    url: error.url,
    error_message: message,
    selector: target.fields[0]?.selector ?? null,
    html_path: null,
    html_snippet: null,
    created_at: new Date().toISOString(),
  })

  const telegram = await sendTelegramAntibotAlert(store, env, target, error.status, error.url)
  const n8n = await sendN8nAntibotWebhook(store, env, {
      targetId: target.id,
      targetName: target.name,
      url: error.url,
      status: error.status,
      errorMessage: message,
    })
  return { failureId, telegram, n8n }
}

async function crawlTarget(store: Store, env: AppEnv, target: CrawlTarget) {
  const started = Date.now()
  const runId = crypto.randomUUID()

  try {
    const latestValues = await store.getLatestItemValues(target.id)
    const { pages, items, goal } = await collectNewItems(target, latestValues)

    const saved = await store.addSuccess(
      {
        id: runId,
        target_id: target.id,
        target_name: target.name,
        url: target.url,
        status: 'success',
        items_count: items.length,
        duration_ms: Date.now() - started,
        error_message: null,
        created_at: new Date().toISOString(),
      },
      items
    )

    return {
      targetId: target.id,
      ok: true as const,
      goal,
      pagesVisited: pages.length,
      items: items.length,
      saved: saved.saved,
      itemsSaved: saved.itemsSaved,
      itemsSkipped: saved.itemsSkipped,
      partial: items.length < goal,
    }
  } catch (error) {
    if (error instanceof AntibotBlockError) {
      const antibot = await handleAntibotBlock(store, env, target, error)
      return {
        targetId: target.id,
        ok: false as const,
        antibot: true,
        status: error.status,
        error: error.message,
        telegram: antibot.telegram,
        n8n: antibot.n8n,
      }
    }

    const message = error instanceof Error ? error.message : String(error)
    const failureId = crypto.randomUUID()
    let htmlSnippet = ''
    try {
      const html = await fetchHtml(target.url)
      htmlSnippet = html?.slice(0, 50000) ?? ''
    } catch {
      htmlSnippet = ''
    }

    const body = {
      failureId,
      targetId: target.id,
      targetName: target.name,
      url: target.url,
      errorMessage: message,
      selector: target.fields[0]?.selector,
      htmlSnippet,
    }

    await store.addFailure({
      id: failureId,
      target_id: target.id,
      target_name: target.name,
      url: target.url,
      error_message: message,
      selector: target.fields[0]?.selector ?? null,
      html_path: null,
      html_snippet: htmlSnippet,
      created_at: new Date().toISOString(),
    })
    await sendN8nFailureWebhook(store, env, body)
    return { targetId: target.id, ok: false as const, error: message }
  }
}

export async function runScheduledCrawls(env: WorkerBindings, options?: { force?: boolean }) {
  const store = createD1Store(env.DB)
  const appEnv = getEnv({ env } as { env: WorkerBindings })
  const schedule = await store.getCrawlSchedule()

  if (!options?.force) {
    const gate = shouldRunCrawl(schedule)
    if (!gate.run) {
      console.log(`[cron] skipped reason=${gate.reason}`, JSON.stringify(schedule))
      return { ran: 0, skipped: true, reason: gate.reason, schedule }
    }
  }

  const targets = await store.getTargets(true)
  const results = []

  for (const target of targets) {
    results.push(await crawlTarget(store, appEnv, target))
  }

  const hadAntibot = results.some((r) => 'antibot' in r && r.antibot)
  if (!hadAntibot) {
    await markCrawlRun(store)
  }

  console.log(`[cron] crawls=${targets.length}`, JSON.stringify(results))
  return { ran: targets.length, skipped: false, schedule, results }
}
