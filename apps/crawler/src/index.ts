import { config } from 'dotenv'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectNewItems } from './collect.js'
import { fetchLatestItemValues } from './fetch-latest.js'
import { fetchTargets } from './fetch-targets.js'
import { notifyApiFailure, notifyApiSuccess } from './notify.js'
import type { CrawlTarget } from './types.js'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
config({ path: resolve(rootDir, '.env') })

async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'CoreSystemsTGR-Crawler/1.0', Accept: 'text/html' },
  })
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${url}`)
  return res.text()
}

async function crawlTarget(target: CrawlTarget) {
  const started = Date.now()
  console.log(`\n→ ${target.name} [${target.crawl_mode}] ${target.url} (meta: ${target.max_pages} novos)`)

  try {
    const latestValues = await fetchLatestItemValues(target.id)
    const { pages, items } = await collectNewItems(target, latestValues)

    await notifyApiSuccess({
      runId: randomUUID(),
      targetId: target.id,
      targetName: target.name,
      url: target.url,
      durationMs: Date.now() - started,
      items,
    })

    console.log(`  ✓ ${items.length} novo(s) em ${pages.length} página(s) visitada(s)`)
    for (const item of items.slice(0, 5)) {
      console.log(`    [${item.name}] ${item.value.slice(0, 60)}`)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const failureId = randomUUID()
    let html = ''
    try {
      html = await fetchHtml(target.url)
    } catch {
      html = ''
    }

    const payload = {
      failureId,
      targetId: target.id,
      targetName: target.name,
      url: target.url,
      errorMessage: message,
      selector: target.fields[0]?.selector,
      htmlSnippet: html.slice(0, 50000),
    }

    await notifyApiFailure(payload)
    console.error(`  ✗ ${message}`)
  }
}

async function main() {
  const argTarget = process.argv.find((a) => a.startsWith('--target='))?.split('=')[1]
  const targets = await fetchTargets(argTarget)

  if (!targets.length) {
    console.error('Nenhum target ativo. Configure em http://localhost:5173/targets')
    process.exit(1)
  }

  console.log(`CoreSystemsTGR Crawler — ${targets.length} target(s)`)
  for (const target of targets) await crawlTarget(target)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
